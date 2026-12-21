import { UIRootNode, Input, UITextNode } from 'cleo'
export default class MobileLayout extends UIRootNode {
 private width=0
 private height=0
 onUpdate(){
  const [w,h]=Input.mouse.viewSize
  if(!w||!h||(w===this.width&&h===this.height))return
  this.width=w
  this.height=h
  // Keep the scores and controls inside a 700-unit minimum layout in portrait.
  const aspect=w/h
  this.matchWidthOrHeight=aspect<700/1080 ? Math.log(1920/700)/Math.log(1920/(1080*aspect)) : 1
  this.getNode<UITextNode>('Prompt')!.fontSize=Input.hasTouchScreen&&aspect>1?34:24
 }
}