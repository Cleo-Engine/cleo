import { ControllerNode, ModelNode, Node, Input } from 'cleo'
export default class Bat extends ControllerNode {
 private paddle!:Node
 private orb!:Node
 private lastX=0
 private sampleIn=0
 private observedZ=0
 onStart(){
  this.paddle=this.controlled!.parent!
  this.orb=this.getNode('../Orb')!
  for(const name of ['Beam','Core']){
   const part=this.paddle.getChildByName(name)[0] as ModelNode
   part.model.material.properties.set('team',this.controlSource==='ai'?1:-1)
  }
 }
 onThink(dt:number){
  if(!this.paddle)return
  const z=this.paddle.position[2]
  let distance=0
  if(this.controlSource==='player'){
   // Drag deltas are already measured per frame in CSS pixels.
   const drag=Input.value('PaddleDrag')
   if(drag!==0){
    const [width,height]=Input.mouse.viewSize
    const courtHeight=Math.min(height*.78,width*.51)
    if(courtHeight>0)distance=drag*10/courtHeight
   }else distance=(Number(Input.pressed('Fall'))-Number(Input.pressed('Rise')))*dt*10.8
  }else if(this.controlSource==='ai'){
   this.sampleIn-=dt
   if(this.sampleIn<=0){
    const [x,,y]=this.orb.position
    this.setBlackboard('incoming',this.orb.visible && x>this.lastX)
    this.observedZ=y
    this.lastX=x
    this.sampleIn=.115
   }
   const target=this.behaviorState==='Intercept'?this.observedZ:0
   const step=dt*6.35
   distance=Math.max(-step,Math.min(step,target-z))
  }
  this.paddle.setZ(Math.max(-3.8,Math.min(3.8,z+distance)))
 }
}