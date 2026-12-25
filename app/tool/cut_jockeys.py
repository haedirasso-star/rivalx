import cv2, numpy as np
D='/tmp/claude-tool-results/0089da89-d0db-5b82-b541-829dfbcac88a/'
L=cv2.imread(D+'mcp-Canva-blob-1798189826449-wbydyg-0ca4e8d9.png'); R=cv2.imread(D+'mcp-Canva-blob-1798189828370-r7dd0q-7583cd86.png')
print(L.shape)
H,W=L.shape[:2]; c=W/2; tops=[int(H*k) for k in (.055,.335,.615)]; h=int(H*.272)
cells=[]
for r in range(3):
    for im in (L,R):
        for k in range(2):
            x=int(c*k); cells.append(im[tops[r]:tops[r]+h, x:x+int(c)].copy())
def cut(im):
    im=cv2.resize(im,None,fx=2,fy=2,interpolation=cv2.INTER_LANCZOS4)
    g=cv2.copyMakeBorder(im,1,1,1,1,cv2.BORDER_CONSTANT,value=(255,255,255))
    m=np.zeros((g.shape[0]+2,g.shape[1]+2),np.uint8)
    cv2.floodFill(g,m,(0,0),0,(5,5,5),(5,5,5),4|cv2.FLOODFILL_MASK_ONLY|cv2.FLOODFILL_FIXED_RANGE|(255<<8))
    bg=m[2:-2,2:-2]>0
    fg=(~bg).astype(np.uint8)*255
    n,lab,st,_=cv2.connectedComponentsWithStats(fg); big=1+np.argmax(st[1:,4]); fg=(lab==big).astype(np.uint8)*255
    fg=cv2.morphologyEx(fg,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8))
    a=cv2.GaussianBlur(cv2.erode(fg,np.ones((3,3),np.uint8)),(3,3),0)
    ys,xs=np.where(a>128)
    return np.dstack([im,a]),(xs.min(),xs.max(),ys.min(),ys.max())
out=[cut(x) for x in cells]
for i,(x,b) in enumerate(out): print(i+1,x.shape,b)
def norm(x,b):
    x0,x1,y0,y1=b; x=x[y0:y1-2,x0:x1+1]; s=300/x.shape[1]
    return cv2.resize(x,(300,int(round(x.shape[0]*s))),interpolation=cv2.INTER_AREA)
arts=[norm(*o) for o in out]
def shift(a,dh,ds,dv):
    b=a.copy(); hsv=cv2.cvtColor(b[:,:,:3],cv2.COLOR_BGR2HSV).astype(np.float32); hh,ww=b.shape[:2]
    yy,xx=np.mgrid[0:hh,0:ww]; face=(yy>hh*.2)&(yy<hh*.455)&(abs(xx-ww/2)<ww*.16)
    k=(hsv[:,:,1]>70)&~face
    hsv[:,:,0]=np.where(k,(hsv[:,:,0]+dh)%180,hsv[:,:,0]); hsv[:,:,1]=np.where(k,np.clip(hsv[:,:,1]*ds,0,255),hsv[:,:,1]); hsv[:,:,2]=np.where(k,np.clip(hsv[:,:,2]*dv,0,255),hsv[:,:,2])
    b[:,:,:3]=cv2.cvtColor(hsv.astype(np.uint8),cv2.COLOR_HSV2BGR); return b
arts+=[shift(arts[0],0,.95,.5),shift(arts[2],0,1,.5),shift(arts[8],-70,.55,.62),shift(arts[9],20,.9,1.1),shift(arts[11],-15,.75,.55),shift(arts[6],-3,.6,.95)]
import os
os.makedirs('out',exist_ok=True)
S=np.full((3*330,6*310,3),(240,243,245),np.uint8)
for i,a in enumerate(arts):
    cv2.imwrite(f'out/j{i+1}.png',a)
    r,k=divmod(i,6); hh,ww=a.shape[:2]; al=a[:,:,3:]/255.; p=S[r*330+5:r*330+5+hh,k*310+5:k*310+5+ww]; p[:]=(p*(1-al)+a[:,:,:3]*al).astype(np.uint8)
cv2.imwrite('sheet.png',S)
