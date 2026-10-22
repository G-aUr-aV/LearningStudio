import sharp from 'sharp';
import {mkdir,copyFile} from 'node:fs/promises';
const directory='qa/evidence';await mkdir(directory,{recursive:true});
for(const [theme,reference,actual]of[['nightfall','nightfall-focus','nightfall-focus'],['daylight','daylight-outline','daylight-pinned'],['parchment','parchment-practice','parchment-reference']]){
  await sharp(`qa/artifacts/${actual}.png`).webp({quality:92}).toFile(`${directory}/${actual}.webp`);
  await sharp({create:{width:2974,height:1058,channels:3,background:'#999'}}).composite([{input:`design/${reference}.png`,left:0,top:0},{input:`qa/artifacts/${actual}.png`,left:1487,top:0}]).webp({quality:92}).toFile(`${directory}/comparison-${theme}.webp`);
}
for(const name of ['library-nightfall','mobile-320-practice','mobile-320-question-jump','mobile-375-guide','touch-375-practice','signin-mobile','signin-device-code','long-guide-practice','intake-extraction','import-duplicate','expanded-exercise','retry-simulation','zoom-equivalent'])await sharp(`qa/artifacts/${name}.png`).webp({quality:90}).toFile(`${directory}/${name}.webp`);
await copyFile('qa/artifacts/results.json',`${directory}/browser-results.json`);
async function stack(name,reference,actual,clip){
  const source=await sharp(reference).extract(clip).png().toBuffer(),rendered=await sharp(actual).extract(clip).png().toBuffer();
  await sharp({create:{width:clip.width,height:clip.height*2,channels:3,background:'#999'}}).composite([{input:source,left:0,top:0},{input:rendered,left:0,top:clip.height}]).webp({quality:94}).toFile(`${directory}/${name}.webp`);
}
await stack('heading-comparison','design/nightfall-focus.png','qa/artifacts/nightfall-focus.png',{left:0,top:0,width:1487,height:288});
await stack('controls-comparison','design/nightfall-focus.png','qa/artifacts/nightfall-focus.png',{left:0,top:818,width:1487,height:240});
await stack('sidebar-comparison','design/daylight-outline.png','qa/artifacts/daylight-pinned.png',{left:1090,top:66,width:397,height:992});
console.log('Saved curated full-view, focused and interaction evidence.');
