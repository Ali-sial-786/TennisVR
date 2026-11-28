import math
m=0.0577; R=0.0335; A=math.pi*R*R; rho=1.21; g=9.81
def cl_cross(v,w): 
    if w==0: return 0
    return 1/(2+v/(R*abs(w)))
def cl_step(v,w):
    if w==0: return 0
    return 1/(2.022+0.981*v/(R*abs(w)))
def cd_step(v,w):
    if w==0: return 0.508
    return 0.508+ (1/(22.503+4.196*(v/(R*abs(w)))**2.5))**0.4
def sim(v0,ang,rpm,h0=1.0,cd=lambda v,w:0.55,cl=cl_cross,tau=None,dt=1e-4,stopnet=False):
    w=rpm*2*math.pi/60  # + = topspin
    x=0;y=h0;vx=v0*math.cos(math.radians(ang));vy=v0*math.sin(math.radians(ang));t=0;ymax=y;ynet=None
    while y>0:
        v=math.hypot(vx,vy)
        k=0.5*rho*A/m*v
        CD=cd(v,w);CL=cl(v,w)
        s=1 if w>=0 else -1
        # topspin lift direction: (vy,-vx)/v for topspin (downward when moving +x)
        ax=-k*CD*vx + s*k*CL*(-vy)*(-1)
        # careful: Magnus = CL * k * (w_hat x v). topspin about -z when moving +x? compute directly:
        # topspin => force perpendicular down-forward: F ~ (vy, -vx)*... for vx>0,vy=0 gives (0,-vx) downward. good.
        ax=-k*CD*vx + s*k*CL*(vy)
        ay=-g-k*CD*vy + s*k*CL*(-vx)
        xo,yo=x,y
        vx+=ax*dt;vy+=ay*dt;x+=vx*dt;y+=vy*dt;t+=dt
        if tau: w*=math.exp(-dt/tau)
        if ynet is None and x>=11.885: ynet=yo+(y-yo)*(11.885-xo)/(x-xo)
        ymax=max(ymax,y)
    return dict(t=round(t,3),x=round(x,2),apex=round(ymax,2),ynet=None if ynet is None else round(ynet,2),vimp=round(math.hypot(vx,vy),1),angimp=round(math.degrees(math.atan2(-vy,vx)),1),vx=round(vx,1),vy=round(vy,1))
import sys
print("Cross check horizontal 30 m/s from 1m")
for cdv in (0.50,0.55,0.60):
    print(cdv,'nospin',sim(30,0,0,cd=lambda v,w,c=cdv:c),'top1200',sim(30,0,1200,cd=lambda v,w,c=cdv:c))
print('stepanek', sim(30,0,0,cd=cd_step,cl=cl_step), sim(30,0,1200,cd=cd_step,cl=cl_step))
print('vacuum',sim(30,0,0,cd=lambda v,w:0))
print('--- angle checks CD .55 Cross CL')
for rpm in (0,1200):
  for a in (4.0,5.5,8.1,11.9):
    print(rpm,a,sim(30,a,rpm,cd=lambda v,w:0.55))
print('--- stepanek')
for rpm in (0,1200):
  for a in (4.0,5.5,8.1,11.9):
    print(rpm,a,sim(30,a,rpm,cd=cd_step,cl=cl_step))
