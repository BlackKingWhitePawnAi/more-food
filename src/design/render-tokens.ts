// Canvas/SVG renderer roles that cannot consume CSS variables directly.
export const chartColors={
 light:{primary:'#2d7a40',secondary:'#633c00',outline:'#73836b',ink:'#182b1b',gold:'#ffd747',surface:'#fffdf5',empty:'#f3f5e9',container:'#d8f5c2',unknown:'#fff3b5',border:'#d5ddce',rgb:'45,122,64'},
 dark:{primary:'#a1d9a4',secondary:'#fff0a3',outline:'#94a38e',ink:'#e7f0e2',gold:'#ffd747',surface:'#162019',empty:'#222e25',container:'#284d2d',unknown:'#594600',border:'#465448',rgb:'161,217,164'}
}as const

export const mapColors={'ocean': '#c8e1eb', 'water': '#b9dbe9', 'green': '#dcebcf', 'land': '#eae8dd', 'site': '#ebe5d7', 'building': '#d9d3c7', 'buildingStroke': '#c9c4b8', 'river': '#aacee1', 'pier': '#a8b4b5', 'rail': '#9a9b99', 'regionalBoundary': '#b3a6a2', 'ferry': '#96b7c8', 'minorRoad': '#d6d0c2', 'minorRoadCenter': '#fffdf5', 'road': '#d7c9a8', 'roadCenter': '#fff8df', 'mainRoad': '#d4b773', 'mainRoadCenter': '#f9e7b7', 'path': '#b3afa2', 'waterText': '#37677c', 'regionText': '#70675f', 'label': '#39453c', 'labelOutline': '#fffdf5'} as const
export const mapFonts={place:"600 13px system-ui, sans-serif",region:"600 12px system-ui, sans-serif",other:"11px system-ui, sans-serif"} as const
export const chartTypography={minimumSize:12,rootRatio:.75} as const

export const chartGeometry={dayLabelMargin:4,selectedBorder:2,border:1} as const
export const chartHeatColor=(rgb:string,ratio:number)=>`rgba(${rgb},${.08+ratio*.38})`
export const mapGeometry={labelOutlineWidth:3} as const
