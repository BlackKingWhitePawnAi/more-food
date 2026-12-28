/** Original deterministic ONNX (no trained weights). Minimal protobuf wire
 * encoder for our fixed graph only; not a general untrusted model parser. */
const bytes=(...parts)=>Uint8Array.from(parts.flatMap(part=>Array.from(part)))
function varint(value){
 const out=[];let v=BigInt(value)
 while(v>=128n){out.push(Number(v&127n)|128);v>>=7n}
 out.push(Number(v));return Uint8Array.from(out)
}
const int=(field,value)=>bytes(varint(field*8),varint(value))
const msg=(field,payload)=>bytes(varint(field*8+2),varint(payload.length),payload)
const str=(field,value)=>msg(field,new TextEncoder().encode(value))
function valueInfo(name,dims){
 const shape=bytes(...dims.map(dim=>msg(1,int(1,dim))))
 return bytes(str(1,name),msg(2,msg(1,bytes(int(1,1),msg(2,shape)))))
}
function node(op,inputs,output){
 return bytes(...inputs.map(n=>str(1,n)),str(2,output),str(4,op))
}
export const INPUT_SHAPE=[1,3,224,224]
export const OUTPUT_SHAPE=[1,8,1,1]
export const EXPECTED=Array.from({length:8},(_,c)=>.5*27*(c+1)/64)
export function graphBytes(){
 // 8 output channels, 3 input channels, 3x3, each output channel constant.
 const raw=new Uint8Array(8*3*3*3*4),view=new DataView(raw.buffer)
 for(let i=0;i<216;i++)view.setFloat32(i*4,(Math.floor(i/27)+1)/64,true)
 const tensor=bytes(...[8,3,3,3].map(dim=>int(1,dim)),int(2,1),str(8,'W'),msg(9,raw))
 const graph=bytes(
  msg(1,node('Conv',['X','W'],'C')),
  msg(1,node('Relu',['C'],'R')),
  msg(1,node('GlobalAveragePool',['R'],'Y')),
  str(2,'original-synthetic-conv'),msg(5,tensor),
  msg(11,valueInfo('X',INPUT_SHAPE)),msg(12,valueInfo('Y',OUTPUT_SHAPE))
 )
 // ModelProto ir_version=8, graph=7, opset_import=8 (standard domain 13).
 return bytes(int(1,8),str(2,'More Food research-only'),msg(7,graph),msg(8,int(2,13)))
}
