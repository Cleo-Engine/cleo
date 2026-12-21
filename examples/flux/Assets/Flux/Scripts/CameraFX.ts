import { CameraNode, ParticleSystemNode } from 'cleo'
export default class CameraFX extends CameraNode {
 private shake=0
 private waitFrame=false
 private pending:ParticleSystemNode|null=null
 burst(side:number,z:number){
  this.shake=.38
  const fx=this.getNode('../..')!.find('Point Flash') as ParticleSystemNode
  fx.setPosition([side*8.85,.45,z])
  fx.tint=side>0?[1,.01,.38,1]:[.01,.8,1,1]
  this.waitFrame=true
  this.pending=fx
 }
 onUpdate(dt:number){
  if(this.waitFrame)this.waitFrame=false
  else if(this.pending){this.pending.restart();this.pending=null}
  const f=114.592*Math.atan(Math.max(.269,.414/Math.max(.3,this.camera.ratio)))
  if(Math.abs(this.camera.fov-f)>.01)this.camera.fov=f
  this.shake=Math.max(0,this.shake-dt)
  const s=this.shake*this.shake*3
  this.setPosition([s*(Math.random()-.5),24+s*(Math.random()-.5),10+s*(Math.random()-.5)])
 }
}