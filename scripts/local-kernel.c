#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/fs.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/xattr.h>
#include <unistd.h>

static int fail(const char *operation) {
  fprintf(stderr, "local-kernel: %s failed (errno=%d)\n", operation, errno);
  return 1;
}

static int number(const char *text, long min, long max, long *out) {
  char *end = NULL;
  errno = 0;
  long value = strtol(text, &end, 10);
  if (errno || !end || *end || value < min || value > max) return 0;
  *out = value;
  return 1;
}

static int pidfd_signal(const char *pid_text, const char *signal_text) {
  long pid, sig;
  if (!number(pid_text, 2, INT32_MAX, &pid) ||
      !number(signal_text, 1, 64, &sig) || sig != SIGTERM) return 2;
#ifdef SYS_pidfd_open
  int fd = (int)syscall(SYS_pidfd_open, (pid_t)pid, 0);
  if (fd < 0) return fail("pidfd_open");
#else
  errno = ENOSYS;
  return fail("pidfd_open unavailable");
#endif
#ifdef SYS_pidfd_send_signal
  int result = (int)syscall(SYS_pidfd_send_signal, fd, (int)sig, NULL, 0);
  int saved = errno;
  close(fd);
  errno = saved;
  return result < 0 ? fail("pidfd_send_signal") : 0;
#else
  close(fd);
  errno = ENOSYS;
  return fail("pidfd_send_signal unavailable");
#endif
}

static int lock_directory(const char *path) {
  int fd = open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
  if (fd < 0) return fail("open lock directory");
  if (flock(fd, LOCK_EX | LOCK_NB) < 0) { close(fd); return fail("flock"); }
  char byte;
  ssize_t got;
  do { got = read(STDIN_FILENO, &byte, 1); } while (got < 0 && errno == EINTR);
  if (got < 0) { close(fd); return fail("lock control pipe"); }
  close(fd);
  return 0;
}

static int xattr(const char *op, const char *path, const char *value) {
  static const char key[] = "user.salonsathi";
  if (!strcmp(op, "xattr-get")) {
    char buffer[512];
    ssize_t length = lgetxattr(path, key, buffer, sizeof(buffer));
    if (length < 0) return fail("lgetxattr");
    if (write(STDOUT_FILENO, buffer, (size_t)length) != length) return fail("write xattr result");
    return 0;
  }
  if (!strcmp(op, "xattr-create")) {
    if (!value || strlen(value) > 256) return 2;
    return lsetxattr(path, key, value, strlen(value), XATTR_CREATE) < 0 ? fail("lsetxattr create") : 0;
  }
  if (!strcmp(op, "xattr-set")) {
    if (!value || strlen(value) > 256) return 2;
    return lsetxattr(path, key, value, strlen(value), 0) < 0 ? fail("lsetxattr") : 0;
  }
  return 2;
}

static int rename_noreplace(const char *from, const char *to) {
#ifdef SYS_renameat2
  return syscall(SYS_renameat2, AT_FDCWD, from, AT_FDCWD, to, RENAME_NOREPLACE) < 0
      ? fail("renameat2 RENAME_NOREPLACE") : 0;
#else
  errno = ENOSYS;
  return fail("renameat2 unavailable");
#endif
}

static int parse_fd_map(const char *text, long *pid, long *fd) {
  char copy[80];
  if (strlen(text) >= sizeof(copy)) return 0;
  strcpy(copy, text);
  char *colon = strchr(copy, ':');
  if (!colon || strchr(colon + 1, ':')) return 0;
  *colon++ = 0;
  return number(copy, 2, INT32_MAX, pid) && number(colon, 64, 255, fd);
}

static int gate(int argc, char **argv) {
  int i = 2;
  long pids[32], fds[32];
  int count = 0;
  while (i < argc && !strcmp(argv[i], "--pidfd")) {
    if (i + 1 >= argc || count == 32 || !parse_fd_map(argv[i + 1], &pids[count], &fds[count])) return 2;
    for (int n = 0; n < count; ++n) if (fds[n] == fds[count]) return 2;
    ++count; i += 2;
  }
  if (i >= argc || strcmp(argv[i++], "--") || i >= argc) return 2;
  int opened[32];
  for (int n = 0; n < count; ++n) {
#ifdef SYS_pidfd_open
    opened[n] = (int)syscall(SYS_pidfd_open, (pid_t)pids[n], 0);
    if (opened[n] < 0) return fail("gate pidfd_open");
    if (dup2(opened[n], (int)fds[n]) < 0) return fail("gate dup2 pidfd");
    int flags = fcntl((int)fds[n], F_GETFD);
    if (flags < 0 || fcntl((int)fds[n], F_SETFD, flags & ~FD_CLOEXEC) < 0) return fail("gate inherit pidfd");
#else
    errno = ENOSYS;
    return fail("gate pidfd unavailable");
#endif
  }
  char release;
  ssize_t got;
  do { got = read(STDIN_FILENO, &release, 1); } while (got < 0 && errno == EINTR);
  if (got != 1 || release != '1') return 1;
  char extra;
  do { got = read(STDIN_FILENO, &extra, 1); } while (got < 0 && errno == EINTR);
  if (got != 0) return 1;
  execv(argv[i], &argv[i]);
  return fail("execv");
}

int main(int argc, char **argv) {
  if (argc < 2) return 2;
  if (!strcmp(argv[1], "signal") && argc == 4) return pidfd_signal(argv[2], argv[3]);
  if (!strcmp(argv[1], "lock") && argc == 3) return lock_directory(argv[2]);
  if (!strcmp(argv[1], "xattr-get") && argc == 3) return xattr(argv[1], argv[2], NULL);
  if ((!strcmp(argv[1], "xattr-create") || !strcmp(argv[1], "xattr-set")) && argc == 4)
    return xattr(argv[1], argv[2], argv[3]);
  if (!strcmp(argv[1], "rename-noreplace") && argc == 4) return rename_noreplace(argv[2], argv[3]);
  if (!strcmp(argv[1], "gate")) return gate(argc, argv);
  return 2;
}
