"""从校验过的本机发行依赖、编译结果和 npm 归档组装三个离线工具包。"""
from pathlib import Path as P
import hashlib,tarfile,json,shutil,sys,gzip
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
version='0.14.0-fw.3'
old=P('dl/package')
P('release').mkdir(exist_ok=True)
v=dict(repository='Mr-sB/OpenFairyGUI',tag='fgui-'+version,version=version,platforms={})
for plat in ['darwin-arm64','linux-x64','win32-x64']:
 win=plat.startswith('win')
 mac=plat.startswith('darwin')
 root=P('build',plat)
 if root.exists():shutil.rmtree(root)
 root.mkdir()
 ext='.exe' if win else ''
 shutil.copy('build/cli.mjs',root)
 shutil.copy('source/adapter/host.lua',root)
 shutil.copy('build/native/'+plat+ext,root/('lua'+ext))
 shutil.copytree(old/'licenses',root/'licenses')
 shutil.copytree(old/'node_modules',root/'node_modules')
 dep=json.loads((old/'versions.json').read_text())['dependencies']
 if not mac:
  for name in ['sharp-darwin-arm64','sharp-libvips-darwin-arm64']:
   shutil.rmtree(root/'node_modules/@img'/name)
   del dep['@img/'+name]
   (root/'licenses'/('@img-'+name+'.txt')).unlink()
  for name in ['sharp-'+plat]+([] if win else ['sharp-libvips-'+plat]):
   dest=root/'node_modules/@img'/name
   dest.mkdir()
   with tarfile.open('dl/'+name+'.tgz') as arc:
    for x in arc:
     assert x.name.startswith('package/') and x.isfile() and '..' not in x.name
     p=dest/x.name[8:]
     p.parent.mkdir(exist_ok=True,parents=True)
     p.write_bytes(arc.extractfile(x).read())
   dep['@img/'+name]=json.loads((dest/'package.json').read_text())['version']
   for f in ('README.md','LICENSE'):
    if (dest/f).is_file():shutil.copy(dest/f,root/'licenses'/('@img-'+name+'-'+f))
 (root/'versions.json').write_text(json.dumps(dict(version=version,platform=plat,node='24.x',lua='5.3.6',dependencies=dep),indent=2))
 shutil.copy('source/NOTICE.md',root)
 checks=root/'SHA256SUMS'
 checks.write_text(''.join(digest(p)+'  '+p.relative_to(root).as_posix()+'\n' for p in sorted(root.rglob('*')) if p.is_file()))
 f=P('release',f'ofgui-cli-{version}-{plat}.tgz')
 with f.open('wb') as raw,gzip.GzipFile(fileobj=raw,mode='wb',mtime=0,compresslevel=6) as gz,tarfile.open(mode='w',fileobj=gz) as arc:
  for p in sorted(root.rglob('*')):
   if p.is_file():
    i=arc.gettarinfo(str(p),arcname=p.relative_to(root).as_posix())
    i.uid=i.gid=i.mtime=0
    i.uname=i.gname=''
    with p.open('rb') as src:arc.addfile(i,src)
 v['platforms'][plat]=dict(file=f.name,sha256=digest(f),manifest=digest(checks))
 print(plat,f.stat().st_size)
P('ofgui/version.json').write_text(json.dumps(v,indent=2)+'\n')
