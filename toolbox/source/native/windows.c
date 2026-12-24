#include <windows.h>
#include <locale.h>
#include <stdlib.h>
#include <stdio.h>
#define main lua_main
#include "lua.c"
#undef main
int wmain(int argc,wchar_t **wide){
  setlocale(LC_CTYPE,".UTF-8");
  char **argv=calloc(argc+1,sizeof(char*));
  for(int i=0;i<argc;i++){
    int count=WideCharToMultiByte(CP_UTF8,0,wide[i],-1,NULL,0,NULL,NULL);
    argv[i]=malloc(count);
    WideCharToMultiByte(CP_UTF8,0,wide[i],-1,argv[i],count,NULL,NULL);
  }
  return lua_main(argc,argv);
}
