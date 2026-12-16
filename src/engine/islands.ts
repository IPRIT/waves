import coordinates from './coordinates.json';
import type { BeachProfile, BottomType } from '../types/waves';

// The coordinate triplets are derived from OSM. Exposure windows, substrate
// and slope are estimated site parameters, not measured soundings.
type Site=[string,string,BottomType,number,number,number,'west'|'south'|'east'|'north',string?];
const sites:Record<keyof typeof coordinates,Site>={
  'ya-nui':['Януй','Ya Nui','bay',.052,198,291,'west','януй януя януе я нуй я-нуй yanui ya nui'],
  'bali-kuta':['Кута','Kuta','sandbar',.032,193,307,'west'],
  'bali-seminyak':['Семиньяк','Seminyak','sand',.034,175,303,'west'],
  'bali-canggu':['Чангу · Бату Болонг','Canggu Batu Bolong','reef',.037,167,284,'west','чангу чанггу бату болонг бату болонт'],
  'bali-echo':['Эхо Бич','Echo Beach','reef',.045,169,275,'west'],
  'bali-jimbaran':['Джимбаран','Jimbaran','bay',.028,234,345,'west'],
  'bali-uluwatu':['Улувату','Uluwatu Suluban','point',.069,206,326,'west','сулубан улувату'],
  'bali-padang':['Паданг-Паданг','Padang Padang','reef',.065,230,348,'west','паданг паданг'],
  'bali-bingin':['Бингин','Bingin','reef',.058,230,348,'west'],
  'bali-dreamland':['Дримленд','Dreamland','sandbar',.061,220,333,'west'],
  'bali-balangan':['Баланган','Balangan','reef',.037,219,336,'west'],
  'bali-melasti':['Меласти','Melasti','reef',.047,127,241,'south'],
  'bali-pandawa':['Пандава','Pandawa','reef',.034,119,228,'south'],
  'bali-nusa-dua':['Нуса-Дуа','Nusa Dua','reef',.036,43,173,'south','нуса дуа'],
  'bali-sanur':['Санур','Sanur','reef',.024,30,149,'east'],
  'bali-keramas':['Керамас','Keramas','point',.056,102,220,'east'],
  'bali-amed':['Амед','Amed','reef',.075,308,78,'east'],
  'bali-lovina':['Ловина','Lovina','sand',.025,266,25,'north'],
};
const cape=(rocky:boolean)=>({present:rocky,rockType:'granite_boulders' as const,lengthM:0,widthM:0,heightM:0,offsetRatio:1});
export const ISLANDS:BeachProfile[]=(Object.keys(sites) as (keyof typeof sites)[]).map(id=>{
  const [nameRu,nameEn,bottomType,tanBeta,windowStartDeg,windowEndDeg,sector,aliases]=sites[id];
  const [lon,lat,facingDeg]=coordinates[id];
  const thai=id==='ya-nui', reef=bottomType==='reef',bay=bottomType==='bay';
  const dark=['bali-amed','bali-lovina','bali-keramas','bali-echo','bali-canggu'].includes(id);
  return {id,nameRu,nameEn,lon,lat,facingDeg,region:thai?'phuket':'bali',regionNameRu:thai?'Пхукет':'Бали',
    basin:thai?'andaman':sector==='north'?'bali_sea':'indian',tanBeta,windowStartDeg,windowEndDeg,
    bottomType,shadowSectors:thai?[{startDeg:241,endDeg:264,attenuation:.58}]:[],
    optimalTideRange:[.31,.76],tideSensitivity:reef?.69:.38,windShelterFactor:bay?.34:.13,
    shorebreakRiskBase:Math.min(.8,tanBeta*11),ripCurrentBase:bay?.28:.59,
    tideStationId:thai?'phuket_west':'bali_'+sector,monsoonPeak:thai?'sw':'both',
    coastalGeometry:{bayCurvature:bay?.78:.29,sandColorHex:dark?'#998678':'#ebd3a9',
      waterTurbidity01:dark?.32:.12,reefDepthM:reef?1.4:null,
      leftHeadland:cape(thai),rightHeadland:cape(thai),offshoreFeatures:[],palmDensity01:.62,beachWidthM:bay?22:31},
    tags:[nameEn,nameRu,aliases??'',thai?'Пхукет':'Bali Бали Индонезия Indonesia'],
    descriptionRu:nameRu+' · '+(thai?'Пхукет':'Бали'),localQuirksRu:[],
  };
});
