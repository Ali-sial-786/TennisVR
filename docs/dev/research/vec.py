import math
m=0.0577; R=0.0335; A=math.pi*R*R; rho=1.21; g=9.81; ALPHA=0.55
def CL(v,w): return 0 if w==0 else 1/(2+v/(R*abs(w)))
def step(s,dt,cd=0.55,k_spin=0.0):
    x,y,vx,vy,w=s
    v=math.hypot(vx,vy); k=0.5*rho*A/m*v; cl=CL(v,w); sg=1 if w>=0 else -1
    ax=-k*cd*vx + sg*k*cl*vy
    ay=-g-k*cd*vy - sg*k*cl*vx
    w*= math.exp(-k_spin*v*dt)
    return (x+vx*dt+0.5*ax*dt*dt, y+vy*dt+0.5*ay*dt*dt, vx+ax*dt, vy+ay*dt, w)
def fly(x,y,v0,ang,rpm,stop_x=None,dt=2e-4,k_spin=0.0067):
    s=(x,y,v0*math.cos(math.radians(ang)),v0*math.sin(math.radians(ang)),rpm*math.pi/30)
    t=0; apex=y; ynet=None
    while True:
        ns=step(s,dt,k_spin=k_spin); t+=dt
        if ynet is None and (s[0]-11.885)*(ns[0]-11.885)<=0 and ns[0]!=s[0]:
            ynet=s[1]+(ns[1]-s[1])*(11.885-s[0])/(ns[0]-s[0])
        s=ns; apex=max(apex,s[1])
        if s[1]<=R and s[3]<0: break
        if stop_x and s[0]>=stop_x: break
    return s,t,apex,ynet
def bounce(vx,vy,w,ey,mu,ex,alpha=ALPHA):
    # vy<0 incoming. w>0 topspin (bottom moves backward). contact vel vc = vx - R w
    vy1=-vy; vy2=ey*vy1; vc=vx-R*w
    J=mu*(1+ey)*vy1  # max friction impulse per unit mass
    dv_grip=alpha*(1+ex)*abs(vc)/(1+alpha)
    if J<dv_grip: # slides throughout
        s=1 if vc>0 else -1
        vx2=vx-s*J; w2=w+s*J/(alpha*R); mode='slide'
    else:
        L=vx+alpha*R*w
        vx2=(L-alpha*ex*vc)/(1+alpha); w2=(L+ex*vc)/((1+alpha)*R); mode='grip'
    return vx2,vy2,w2,mode
def fmt(d): return ', '.join(f'{k}={v:.2f}' if isinstance(v,float) else f'{k}={v}' for k,v in d.items())
SURF={'hard':(0.80,0.60,0.10),'clay':(0.83,0.75,0.10),'grass':(0.78,0.58,0.05)}
print('== CPR test 30 m/s @16deg no spin ==')
for n,(ey,mu,ex) in SURF.items():
    vx=30*math.cos(math.radians(16)); vy=-30*math.sin(math.radians(16))
    vx2,vy2,w2,mode=bounce(vx,vy,0,ey,mu,ex)
    print(n,fmt(dict(vx2=vx2,vy2=vy2,spd=math.hypot(vx2,vy2),ang=math.degrees(math.atan2(vy2,vx2)),rpm=w2*30/math.pi,mode=mode,cpr=100*(1-mu)+150*(0.81-ey))))
def find_angle(x0,y0,v0,rpm,target,lo=-15,hi=70):
    for _ in range(60):
        mid=(lo+hi)/2; s,t,a,yn=fly(x0,y0,v0,mid,rpm)
        if s[0]<target: lo=mid
        else: hi=mid
    return mid
def case(name,x0,y0,v0,rpm,target=None,ang=None,surf='hard'):
    if ang is None: ang=find_angle(x0,y0,v0,rpm,target)
    s,t,apex,yn=fly(x0,y0,v0,ang,rpm)
    x,y,vx,vy,w=s
    ey,mu,ex=SURF[surf]
    vx2,vy2,w2,mode=bounce(vx,vy,w,ey,mu,ex)
    # continue post-bounce to x=23.77+? measure height at opponent baseline (x=23.77) or apex
    s2=(x,R,vx2,vy2,w2); t2=0; apex2=R; hb=None
    while t2<2.0:
        ns=step(s2,2e-4); t2+=2e-4
        if hb is None and s2[0]<23.77<=ns[0]: hb=(ns[1],t2,math.hypot(ns[2],ns[3]))
        s2=ns; apex2=max(apex2,s2[1])
        if s2[1]<R: break
    print(f'-- {name} [{surf}] launch x0={x0} h0={y0} v0={v0} m/s ang={ang:.1f} deg spin={rpm} rpm')
    print('   ',fmt(dict(land_x=x,t_flight=t,apex=apex,net_h=yn if yn else -1,v_in=math.hypot(vx,vy),inc_ang=math.degrees(math.atan2(-vy,vx)),rpm_in=w*30/math.pi)))
    print('   ',fmt(dict(v_out=math.hypot(vx2,vy2),out_ang=math.degrees(math.atan2(vy2,vx2)),rpm_out=w2*30/math.pi,mode=mode,apex_after=apex2)), 'at_baseline(h,t,v)=',None if hb is None else tuple(round(q,2) for q in hb))
case('Rally FH topspin',0,1.0,33,2500,target=21.0)
case('Rally FH topspin',0,1.0,33,2500,target=21.0,surf='clay')
case('Rally FH topspin',0,1.0,33,2500,target=21.0,surf='grass')
case('Flat drive',0,1.0,35,800,target=21.0)
case('Club FH',0,0.9,24,1500,target=20.0)
case('Slice BH',0,1.0,26,-1500,target=20.5)
case('Flat 1st serve',0,2.85,55,1500,target=17.5)
case('Kick 2nd serve (2D topspin)',0,2.75,40,4000,target=17.0)
case('Kick 2nd serve (2D topspin)',0,2.75,40,4000,target=17.0,surf='clay')
case('Topspin lob',0,1.0,20,3000,target=22.0)
case('Defensive lob',0,0.8,22,500,target=22.0)
case('Drop shot',8,0.9,12,-2500,target=14.5)
print('== drops ==')
for h in (1.0,2.54):
    v=math.sqrt(2*g*h); print(h,'rebound h at ey=.75',0.75**2*h,'ey .76', .76**2*h)
