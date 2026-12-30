/** Library-neutral model for a multi-series time chart. Null never means zero. */
export interface SeriesValue {value:number|null;partial?:boolean;estimated?:boolean;empty?:boolean;events?:number}
export interface ChartSeries {id:string;label:string;unit:'ккал'|'г';displayUnit?:string;values:readonly SeriesValue[]}
