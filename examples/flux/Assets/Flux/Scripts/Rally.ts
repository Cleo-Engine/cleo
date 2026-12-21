import { ModelNode, Node, Input, UITextNode } from 'cleo'
import CameraFX from '@/Flux/Scripts/CameraFX'
export default class Rally extends ModelNode {
 private left!:Node
 private right!:Node
 private lens!:CameraFX
 private prompt!:UITextNode
 private points=[0,0]
 private speed=0
 private dx=1
 private dz=0
 private delay=0
 private winner=false
 private touchMode=false
 private padMode=false
 private controls(){
  if(this.winner){
   const result=this.points[0]>=7?'YOU WIN':'CPU WINS'
   this.prompt.text=result+'   /   '+(this.touchMode?'TAP':this.padMode?'A':'SPACE')+' TO REPLAY'
  }else{
   this.prompt.text=this.touchMode?'TAP TO SERVE   /   DRAG TO MOVE':this.padMode?'A TO SERVE   /   D-PAD TO MOVE':'SPACE   /   SERVE      •      W S   /   MOVE'
  }
 }
 private returns=0
 private pulses=[0,0]
 private pulse(index:number,remaining:number){
  this.pulses[index]=remaining
  const t=Math.min(1,remaining/.24)
  const strength=t*t*(3-2*t)
  const bat=index===0?this.left:this.right
  for(const name of ['Beam','Core'])bat.getNode<ModelNode>(name)!.model.material.properties.set('pulse',strength)
 }
 // -1 is the magenta player, +1 the cyan CPU. Zero is an untouched serve.
 lastHit=0
 private setGlow(side:number){
  this.lastHit=side
  this.model.material.properties.set('owner',side)
  const surface=(this.findNode('Surface') as ModelNode).model.material
  surface.properties.set('actors',[this.left.position[2],this.right.position[2],side,1])
 }
 private label(name:string){return this.findNode(name) as UITextNode}
 onStart(){
  this.left=this.getNode('../Player')!
  this.right=this.getNode('../CPU')!
  this.lens=this.findNode('Lens') as CameraFX
  this.prompt=this.label('Prompt')
  this.touchMode=Input.hasTouchScreen
  this.controls()
 }
 private scoreboard(){
  this.label('Score').text=String(this.points[0]).padStart(2,'0')
  this.label('Rival').text=String(this.points[1]).padStart(2,'0')
 }
 private serve(){
  if(this.winner){this.points=[0,0];this.winner=false;this.scoreboard()}
  this.setGlow(0)
  this.visible=true
  this.setPosition([0,.34,0])
  let angle=(.27+Math.random()*.26)*(Math.random()<.5?-1:1)
  this.dx=Math.cos(angle);this.dz=Math.sin(angle)
  this.speed=8.6;this.returns=0
  this.prompt.text='FIRST TO 7'
 }
 onUpdate(delta:number){
  for(let i=0;i<2;i++)if(this.pulses[i]>0)this.pulse(i,Math.max(0,this.pulses[i]-delta))
  const device=Input.device('Serve')||Input.device('PaddleDrag')||Input.device('Rise')||Input.device('Fall')
  if(device && (this.touchMode!==(device==='touch')||this.padMode!==(device==='gamepad'))){
   this.touchMode=device==='touch'
   this.padMode=device==='gamepad'
   if(!this.speed && (this.delay<=0||this.winner))this.controls()
  }
  if(!this.speed){
   if(this.winner&&Input.started('Serve')){
    this.delay=0
    this.serve()
   }else if(this.delay>0){
    this.delay-=delta
    if(this.delay<=0&&!this.winner)this.serve()
   }else if(Input.started('Serve'))this.serve()
   return
  }
  let [x,,z]=this.position
  for(let remaining=Math.min(.08,delta);remaining>0;){
   const dt=Math.min(remaining,.1/this.speed)
   remaining-=dt
   let last=x
   this.speed+=dt*.24
   x+=this.dx*this.speed*dt
   z+=this.dz*this.speed*dt
   if(Math.abs(z)>4.715){
    z=Math.sign(z)*(9.43-Math.abs(z));this.dz*=-1
   }
   let side=Math.sign(this.dx)
   if(last*side<7.505&&x*side>=7.505){
    let offset=z-(side<0?this.left:this.right).position[2]
    if(Math.abs(offset)<1.39){
     this.pulse(side<0?0:1,.30)
     this.setGlow(side)
     let a=offset*.74
     this.dx=-side*Math.cos(a);this.dz=Math.sin(a)
     x=side*7.5;this.speed+=.32
     this.prompt.text='RALLY   '+(++this.returns)+'     /     FIRST TO 7'
    }
   }
   if(Math.abs(x)>9){
    this.lens.burst(side,z)
    let index=side>0?0:1
    this.winner=++this.points[index]>=7
    this.scoreboard()
    if(this.winner)this.controls()
    else this.prompt.text=index?'CPU POINT':'YOUR POINT'
    this.speed=0;this.delay=1.32;this.visible=false
    break
   }
  }
  this.setPosition([x,.34,z])
 }
}