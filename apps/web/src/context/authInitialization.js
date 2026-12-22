export const initializeAuthenticatedCsrf = async (refreshUser, fetchCsrfToken) => {
  const user = await refreshUser();
  if (user) await fetchCsrfToken();
  return user;
};
