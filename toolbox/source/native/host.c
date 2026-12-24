// Build with Lua 5.3.6 in place of linit.c. No shell interpolation for paths.
#define luaL_openlibs ofgui_openlibs
#include "linit.c"
#undef luaL_openlibs
#include <errno.h>
#ifdef _WIN32
#include <direct.h>
#include <windows.h>
#else
#include <sys/stat.h>
#endif
static int mk(lua_State *L) {
  const char *s = luaL_checkstring(L,1);
#ifdef _WIN32
  wchar_t p[32768];
  if (!MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s,-1,p,32768)) return luaL_error(L,"invalid path");
  int rc=_wmkdir(p);
#else
  int rc=mkdir(s,0777);
#endif
  if (rc && errno!=EEXIST) return luaL_error(L,"mkdir failed: %s",s);
  lua_pushboolean(L,1);
  return 1;
}
void luaL_openlibs(lua_State *L) {
  ofgui_openlibs(L);
  lua_pushcfunction(L,mk);
  lua_setglobal(L,"ofgui_mkdir");
}
