import Rally from '@/Flux/Scripts/Rally'
import { ModelNode, Texture, TextureManager, Node } from 'cleo'
export default class Flow extends ModelNode {
 private field=new Float32Array(144*80*4)
 private next=new Float32Array(this.field.length)
 private pressure=new Float32Array(144*80)
 private clock=0
 private pixels=new Uint8Array(this.field.length)
 private map!:Texture
 private token=''
 private bodies:Node[]=[]
 private last:number[][]=[]
 onStart(){
  this.pixels.fill(128)
  for(let k=2;k<this.pixels.length;k+=4)this.pixels[k]=this.pixels[k+1]=0
  const manager=TextureManager.Instance
  const slot=this.getNodesByName(this.name).findIndex(n=>n.id===this.id)
  this.token='Flux Wake '+(slot+1)
  const existing=manager.getTexture(this.token)
  this.map=existing || new Texture({mipMap:false,minFilter:'linear',magFilter:'linear'})
  if(!existing){
   this.map.createFromData(this.pixels,144,80,'clamp')
   manager.addTexture(this.map,this.token)
  }
  this.model.material.textures.set('flowMap',this.token)
  this.bodies=['Player','CPU','Orb'].map(n=>this.findNode(n)!)
  if(this.bodies.some(n=>!n))return
  this.last=this.bodies.map(n=>Array.from(n.position))
 }
 onDespawn(){ if(this.token)TextureManager.Instance.removeTexture(this.token) }
 onUpdate(delta:number){
  if(this.last.length!==3)return
  const h=Math.min(.04,delta), a=this.field,b=this.next,row=576,P=this.pressure
  this.clock+=h
  const owner=(this.bodies[2] as Rally).lastHit || 0
  // Backtrace velocity and dye, then relax pressure from local divergence.
  for(let y=1;y<79;y++)for(let x=1;x<143;x++){
   let i=y*row+x*4
   let X=Math.min(142.99,Math.max(0,x-a[i]*h*8)),Y=Math.min(78.99,Math.max(0,y-a[i+1]*h*8))
   let j=(Y|0)*row+(X|0)*4,u=X%1,v=Y%1
   for(let k=0;k<4;k++,j++){
    b[i+k]=((a[j]*(1-u)+a[j+4]*u)*(1-v)+(a[j+row]*(1-u)+a[j+row+4]*u)*v)*(1-h*(k>=2 ? .86:.94))
   }
  }
  this.bodies.forEach((body,k)=>{
   const [x,,z]=body.position,old=this.last[k]
   let dx=(x-old[0])/Math.max(.006,h),dz=(z-old[2])/Math.max(.006,h)
   old[0]=x;old[2]=z
   const ball=k===2
   if(!body.visible||Math.abs(dx)>50){
    return
   }
   const speed=Math.hypot(dx,dz),ux=dx/Math.max(.1,speed),uz=dz/Math.max(.1,speed)
   const cx=x*8+71.5,cy=z*8+39.5
   for(let Y=Math.max(1,Math.floor(cy)-17);Y<=Math.min(78,cy+17);Y++)
    for(let X=Math.max(1,Math.floor(cx)-13);X<=Math.min(142,cx+13);X++){
     const r=X-cx,s=Y-cy,i=Y*row+4*X
     const across=s*ux-r*uz
     const d=ball?s:Math.max(0,Math.abs(s)-8)
     const radius=r*r+d*d
     const core=Math.exp(-.052*radius)
     const weight=Math.min(1,h*21)*core
     // Counter-rotating eddies to either side of the moving sphere.
     const swirl=ball?Math.tanh(across*.52)+.42*Math.sin(this.clock*8):Math.sign(x)
     const curl=Math.exp(-.017*radius)*swirl*Math.min(1,h*12)
     b[i]+=(dx*.5-b[i])*weight-s*.41*curl
     b[i+1]+=(dz*.5-b[i+1])*weight+r*.41*curl
     let pink=k===1?1:0
     if(ball){
      pink=owner===0 ? .5 : owner<0 ? 1 : 0
      // Displace the other pigment in the fresh trail, leaving older eddies to mix.
      b[i+2]*=1-weight*pink
      b[i+3]*=1-weight*(1-pink)
     }
     const amount=weight*(ball ? .15+Math.min(.85,speed*.085):.13+.045*speed)
     b[i+2]=Math.min(1,b[i+2]+amount*(1-pink))
     b[i+3]=Math.min(1,b[i+3]+amount*pink)
    }
  })
  // Relax pressure on a separate grid so both dye concentrations are advected independently.
  for(let pass=0;pass<3;pass++){
   for(let y=1;y<79;y++)for(let x=1;x<143;x++){
    const n=y*144+x,i=n*4
    P[n]=.247*(P[n-1]+P[n+1]+P[n-144]+P[n+144]-.5*(b[i+4]-b[i-4]+b[i+row+1]-b[i-row+1]))
   }
  }
  for(let y=1;y<79;y++)for(let x=1;x<143;x++){
   let n=y*144+x,i=n*4
   b[i]=Math.min(8,Math.max(-8,b[i]-.5*(P[n+1]-P[n-1])))
   b[i+1]=Math.min(8,Math.max(-8,b[i+1]-.5*(P[n+144]-P[n-144])))
   this.pixels[i]=Math.max(0,Math.min(255,128+18*b[i]))
   this.pixels[i+1]=Math.max(0,Math.min(255,128+18*b[i+1]))
   this.pixels[i+2]=255*b[i+2]
   this.pixels[i+3]=255*b[i+3]
  }
  this.field=b;this.next=a
  this.map.updateRegion(0,0,144,80,this.pixels)
  let m=this.model.material
  m.properties.set('origin',[this.worldPosition[0],this.worldPosition[2]])
  m.properties.set('actors',[this.last[0][2],this.last[1][2],owner,1])
  m.properties.set('orbit',this.bodies[2].visible?[this.last[2][0],this.last[2][2]]:[30,30])
 }
}