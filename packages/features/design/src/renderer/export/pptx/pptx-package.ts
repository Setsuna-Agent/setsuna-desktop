import { strToU8 } from 'fflate';
import { createDesignArchive } from '../design-archive.js';
import { xml } from './pptx-values.js';

const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const namespaces = `xmlns:p="${presentation}" xmlns:a="${drawing}" xmlns:r="${relationships}"`;
const mime = 'application/vnd.openxmlformats-officedocument';
const treeRoot = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
const blankSlide = `<p:cSld><p:spTree>${treeRoot}</p:spTree></p:cSld>`;
const inheritColors = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';

function relationship(id: string, type: string, target: string) {
  return `<Relationship Id="${id}" Type="${relationships}/${type}" Target="${target}"/>`;
}

export function createPowerPointPackage(size: { width: number; height: number }, signal: AbortSignal) {
  const { add, finish } = createDesignArchive(signal);
  const types: string[] = [];
  const slides: string[] = [];
  const links = [relationship('master', 'slideMaster', 'slideMasters/slideMaster1.xml')];
  let imageCount = 0;

  function part(path: string, type: string, body: string) {
    types.push(`<Override PartName="/ppt/${path}" ContentType="${mime}.${type}+xml"/>`);
    add('ppt/' + path, strToU8(body));
  }
  function rels(path: string, ...entries: string[]) {
    add(path, strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.join('')}</Relationships>`));
  }

  // All slides share one blank layout. Media targets are package-local names, never paths from the project.
  rels('_rels/.rels', relationship('deck', 'officeDocument', 'ppt/presentation.xml'));
  part('slideMasters/slideMaster1.xml', 'presentationml.slideMaster',
    `<p:sldMaster ${namespaces}>${blankSlide}`
    + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
    + 'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
    + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="layout"/></p:sldLayoutIdLst></p:sldMaster>');
  rels('ppt/slideMasters/_rels/slideMaster1.xml.rels', relationship('layout', 'slideLayout', '../slideLayouts/slideLayout1.xml'),
    relationship('theme', 'theme', '../theme/theme1.xml'));
  part('slideLayouts/slideLayout1.xml', 'presentationml.slideLayout',
    `<p:sldLayout ${namespaces} type="blank" preserve="1">${blankSlide}${inheritColors}</p:sldLayout>`);
  rels('ppt/slideLayouts/_rels/slideLayout1.xml.rels', relationship('master', 'slideMaster', '../slideMasters/slideMaster1.xml'));
  part('theme/theme1.xml', 'theme', theme());

  function addImage(data: Uint8Array, extension: string) {
    const file = `image${++imageCount}.${extension}`;
    add('ppt/media/' + file, data, true);
    return file;
  }

  function addSlide(title: string, shapes: string, images: ReadonlyMap<string, string>) {
    const index = slides.length + 1;
    const file = `slide${index}.xml`;
    slides.push(`<p:sldId id="${255 + index}" r:id="s${index}"/>`);
    links.push(relationship('s' + index, 'slide', 'slides/' + file));
    part('slides/' + file, 'presentationml.slide', `<p:sld ${namespaces}><p:cSld name="${xml(title)}">`
      + `<p:spTree>${treeRoot}${shapes}</p:spTree></p:cSld>${inheritColors}</p:sld>`);
    rels(`ppt/slides/_rels/${file}.rels`, relationship('layout', 'slideLayout', '../slideLayouts/slideLayout1.xml'),
      ...Array.from(images, ([file, id]) => relationship(id, 'image', '../media/' + file)));
  }

  function save() {
    part('presentation.xml', 'presentationml.presentation.main',
      `<p:presentation ${namespaces}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="master"/></p:sldMasterIdLst>`
      + `<p:sldIdLst>${slides.join('')}</p:sldIdLst><p:sldSz cx="${size.width}" cy="${size.height}"/>`
      + '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>');
    rels('ppt/_rels/presentation.xml.rels', ...links);
    add('[Content_Types].xml', strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'
      + `<Default Extension="jpg" ContentType="image/jpeg"/>${types.join('')}</Types>`));
    return finish();
  }
  return { addImage, addSlide, save };
}

// DrawingML requires three entries in each style list, even when every exported object has explicit paint.
function theme() {
  const colors = { dk1: '000000', lt1: 'FFFFFF', dk2: '243447', lt2: 'F2F4F7', accent1: '446EB5', accent2: 'E67848',
    accent3: '9299A4', accent4: 'E6AE36', accent5: '52A0CF', accent6: '60A176', hlink: '2457BB', folHlink: '7544A0' };
  const palette = Object.entries(colors).map(([key, value]) => `<a:${key}><a:srgbClr val="${value}"/></a:${key}>`).join('');
  const font = '<a:latin typeface="Arial"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const lines = [6350, 12700, 19050].map((w) => `<a:ln w="${w}">${fill}</a:ln>`).join('');
  return `<a:theme xmlns:a="${drawing}" name="Setsuna"><a:themeElements><a:clrScheme name="Setsuna">${palette}</a:clrScheme>`
    + `<a:fontScheme name="Setsuna"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme>`
    + `<a:fmtScheme name="Setsuna"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${lines}</a:lnStyleLst>`
    + `<a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>`
    + `<a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}
