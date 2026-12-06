export type ScanFilter = "original" | "gray" | "bw" | "text" | "contrast";
export function resizedDimensions(width:number,height:number,maxDimension=2000){const scale=Math.min(1,maxDimension/Math.max(width,height));return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};}
export function canvasFilter(filter:ScanFilter){return filter==="gray"?"grayscale(1)":filter==="bw"?"grayscale(1) contrast(2)":filter==="text"?"contrast(1.15)":filter==="contrast"?"contrast(1.4)":"none";}
