# Draws random digits and letters in many fonts (fonts/*.ttf) as 48x64 gray pictures: python3 gen.py <seed> <count>. Seeds from 100 up use the held-out fonts.
import glob,os,random,sys,io
import numpy as np
from PIL import Image,ImageDraw,ImageFont,ImageFilter
from fontTools.ttLib import TTFont
seed=int(sys.argv[1]);N=int(sys.argv[2]);random.seed(seed);np.random.seed(seed)
fs=sorted(glob.glob('fonts/*.ttf'));fonts=[(os.path.basename(f).split('-latin')[0],f) for f in fs]
fams=sorted({a for a,_ in fonts});hold=set(fams[::9])
use=[f for a,f in fonts if (a in hold)==(seed>=100)]
cache={}
def F(f,s):
    k=(f,s)
    if k not in cache: cache[k]=ImageFont.truetype(f,s)
    return cache[k]
LET='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghkmnpqrstuvwxyz-+:/#&?%$'
X=np.zeros((N,64,48),np.uint8);Y=np.zeros(N,np.uint8)
for i in range(N):
    dg=random.random()<.72
    ch=random.choice('0123456789') if dg else random.choice(LET)
    f=random.choice(use);sz=random.randint(16,46)
    bg=random.randint(0,140);fg=random.randint(bg+70,255)
    im=Image.new('L',(48,64),bg);d=ImageDraw.Draw(im)
    if random.random()<.4:
        a=np.asarray(im,float)+np.linspace(-1,1,64)[:,None]*random.uniform(-20,20);im=Image.fromarray(np.clip(a,0,255).astype('u1'));d=ImageDraw.Draw(im)
    ft=F(f,sz);x0,y0,x1,y1=d.textbbox((0,0),ch,font=ft)
    w,h=x1-x0,y1-y0
    if w>42 or h>56 or h<9: ft=F(f,24);x0,y0,x1,y1=d.textbbox((0,0),ch,font=ft);w,h=x1-x0,y1-y0
    px,py=(48-w)/2-x0+random.uniform(-2,2),(64-h)/2-y0+random.uniform(-2,2)
    r=random.random()
    if r<.25: o=random.randint(1,2);d.text((px+o,py+o),ch,font=ft,fill=max(0,bg-random.randint(20,80)))
    elif r<.45: d.text((px,py),ch,font=ft,fill=bg//3,stroke_width=random.randint(1,2),stroke_fill=max(0,bg//4))
    d.text((px,py),ch,font=ft,fill=fg)
    if random.random()<.5:
        s=random.uniform(-.25,.25);sx=random.uniform(.8,1.25);im=im.transform((48,64),Image.AFFINE,(sx,s,24-sx*24-s*32,0,1,0),Image.BICUBIC,fillcolor=bg)
    if random.random()<.5:
        k=random.uniform(.45,.95);im=im.resize((int(48*k),int(64*k)),Image.BILINEAR).resize((48,64),Image.BICUBIC)
    im=im.filter(ImageFilter.GaussianBlur(random.uniform(0,.9)))
    a=np.asarray(im,float)+np.random.normal(0,random.uniform(0,6),(64,48));im=Image.fromarray(np.clip(a,0,255).astype('u1'))
    if random.random()<.5:
        b=io.BytesIO();im.save(b,'JPEG',quality=random.randint(25,80));im=Image.open(b)
    X[i]=np.asarray(im);Y[i]=int(ch) if dg else 10
X.tofile(f'x{seed}.bin');Y.tofile(f'y{seed}.bin')
