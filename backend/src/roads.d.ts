declare module '#roads/index.json' {
  const index: import('@kk/geo').RoadIndex;
  export default index;
}
declare module '#roads/*.json' {
  const road: import('@kk/geo').RoadFile;
  export default road;
}
