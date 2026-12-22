"""Evaluate the actual marker script with Lua alone and in-memory command fixtures."""
import ctypes as c
from pathlib import Path


def evaluate(current, size):
    # liblua is used only in offline tests. No Redis binary or network is involved.
    lua = c.CDLL('liblua5.4.so.0')
    ptr = c.c_void_p
    lua.luaL_newstate.restype = ptr
    state = lua.luaL_newstate()
    lua.luaL_loadstring.argtypes = [ptr, c.c_char_p]
    lua.lua_pcallk.argtypes = [ptr, c.c_int, c.c_int, c.c_int, c.c_ssize_t, ptr]
    lua.lua_tointegerx.argtypes = [ptr, c.c_int, ptr]
    lua.lua_close.argtypes = [ptr]
    code = """
KEYS = {'identity'}
ARGV = {'ours'}
local writes = 0
redis = {call = function(command, key, value, option)
  if command == 'GET' and key == KEYS[1] then return CURRENT end
  if command == 'DBSIZE' then return SIZE end
  if command == 'SET' and key == KEYS[1] and value == ARGV[1] and option == 'NX' then
    writes = writes + 1
    return true
  end
  invalid_command()
end}
local function run()
""".replace('CURRENT', current).replace('SIZE end', str(size) + ' end')
    code += (Path(__file__).resolve().parents[1]/'apps/server/scripts/marker.lua').read_text()
    code += '\nend\nlocal result = run()\nreturn result, writes'
    try:
        if lua.luaL_loadstring(state, code.encode()) or lua.lua_pcallk(state, 0, 2, 0, 0, None):
            raise AssertionError('marker fixture failed')
        return tuple(lua.lua_tointegerx(state, i, None) for i in (1, 2))
    finally:
        lua.lua_close(state)
