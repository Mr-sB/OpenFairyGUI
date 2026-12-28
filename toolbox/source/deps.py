"""在 toolbox 目录内准备发布依赖。归档经固定摘要校验后再解压。"""
import base64,hashlib,subprocess,tarfile
from pathlib import Path
dl=Path('dl')
dl.mkdir(exist_ok=True)
def fetch(path,url,want):
    if not path.is_file():
        subprocess.run(['curl','-q','--proto','=https','-fsSL','--retry','2',url,'-o',str(path)],check=True)
    data=path.read_bytes()
    got=hashlib.sha256(data).hexdigest() if len(want)==64 else base64.b64encode(hashlib.sha512(data).digest()).decode()
    if got!=want:raise ValueError('校验失败 '+str(path))

if __name__=='__main__':
    libs={
        'sharp-win32-x64':('0.35.5','x76eH0vEiHlcMQu8Y8IenntaACtddpT6W0wmXtWrnKcnKI7ME5DdgqhAD6SEWOEl1v2zDvkZDhFA9KnURwpfqg=='),
        'sharp-linux-x64':('0.35.5','SxFtLTeJInhAA9Q836kux2vZNeOBQEx658qvbboZScr0wIARym3IcGmW7KpVD5sbVg0Ojy+udFQdayYIZyoNog=='),
        'sharp-libvips-linux-x64':('1.3.4','GJ//SSXbnwSDes02umB3nDJLFcQzw8a18V8fyhqr6tV515tOEMdImjjxj1AoafMRz56F3PHgftnj1QEKSU1zkw==')
    }
    for name,(version,checksum) in libs.items():
        fetch(dl/(name+'.tgz'),f'https://registry.npmjs.org/@img/{name}/-/{name}-{version}.tgz',checksum)
    fetch(dl/'runtime-darwin-fw3.tgz','https://github.com/Mr-sB/OpenFairyGUI/releases/download/fgui-0.14.0-fw.3/ofgui-cli-0.14.0-fw.3-darwin-arm64.tgz','564f43f3091babcacfce93f52f7fc82a930b431577bea6e54150464e2a038279')
    fetch(dl/'lua.tgz','https://www.lua.org/ftp/lua-5.3.6.tar.gz','fc5fd69bb8736323f026672b1b7235da613d7177e72558893a0bdcd320466d60')
    # 只复用上一版的依赖和许可，不能把旧入口打进新版本。
    dest=dl/'package'
    dest.mkdir(exist_ok=True)
    subprocess.run(['tar','-xzf',str(dl/'runtime-darwin-fw3.tgz'),'-C',str(dest),'licenses','node_modules','versions.json'],check=True)
    subprocess.run(['tar','-xzf',str(dl/'lua.tgz'),'-C',str(dl)],check=True)
