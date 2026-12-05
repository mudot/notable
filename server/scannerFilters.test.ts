import { describe,expect,it } from "vitest";
import { canvasFilter,resizedDimensions } from "../client/src/lib/scannerFilters";
describe("Scanner image processing helpers",()=>{
 it("preserves small image dimensions",()=>expect(resizedDimensions(800,600)).toEqual({width:800,height:600}));
 it("resizes large photo to maximum 2000px while preserving ratio",()=>expect(resizedDimensions(4000,3000)).toEqual({width:2000,height:1500}));
 it("covers each live Canvas filter preset",()=>expect(["original","gray","bw","contrast"].map(f=>canvasFilter(f as never))).toEqual(["none","grayscale(1)","grayscale(1) contrast(2)","contrast(1.4)"]));
});
