// Length is TOTAL length (snout to caudal tip), in metres, never mesh radius.
// Cruise/burst rates are modelling assumptions in body lengths/s, NOT measured
// per-species performance or Ucrit. Sources and uncertainty: docs/marine-ecology.md.
export const FISH_SPECIES = [
  { id:'chromis', name:'青绿光鳃鱼', scientific:'Chromis viridis', count:36,
    length:[.045,.095], maxLength:.10, cruiseBL:[.65,1.4], burstBL:5,
    altitude:[.65,2.2], depthRatio:.38, widthRatio:.13, schooling:1,
    color:[.24,.58,.55], stripes:0, tailFork:.13,
    source:'https://fishesofaustralia.net.au/Home/species/329' },
  { id:'sergeant', name:'条纹雀鲷', scientific:'Abudefduf vaigiensis', count:20,
    length:[.08,.18], maxLength:.20, cruiseBL:[.7,1.6], burstBL:4.5,
    altitude:[1.2,4.5], depthRatio:.48, widthRatio:.15, schooling:.7,
    color:[.64,.68,.57], stripes:5, tailFork:.13,
    source:'https://australian.museum/learn/animals/fishes/indo-pacific-sergeant-abudefduf-vaigiensis-quoy-gaimard-1825/' },
  { id:'tang', name:'横带刺尾鱼', scientific:'Acanthurus triostegus', count:14,
    length:[.12,.24], maxLength:.27, cruiseBL:[.7,1.7], burstBL:4,
    altitude:[.22,1.3], depthRatio:.43, widthRatio:.12, schooling:.8,
    color:[.67,.70,.61], stripes:6, tailFork:.045,
    source:'https://fishesofaustralia.net.au/home/species/2191' },
  { id:'goatfish', name:'多带副绯鲤', scientific:'Parupeneus multifasciatus', count:8,
    length:[.16,.30], maxLength:.35, cruiseBL:[.35,1.0], burstBL:3.5,
    altitude:[.10,.48], depthRatio:.24, widthRatio:.16, schooling:.12,
    color:[.56,.40,.30], stripes:4, tailFork:.10,
    source:'https://fishesofaustralia.net.au/home/species/592' },
];
export const FISH_COUNT=FISH_SPECIES.reduce((n,s)=>n+s.count,0);
export function randomFor(seed) {
  let state=seed>>>0;
  return ()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
}
