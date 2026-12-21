// Counties of the UK, for the place a piece shows and for the regions map.
// x and y place each county on a tile map (a simplified map where every county is one square,
// roughly where it sits).

const COUNTIES = [
  // Scotland (broad areas)
  ['orkney-shetland', 'Orkney and Shetland', 'Scotland', 8, 0],
  ['western-isles', 'Western Isles', 'Scotland', 4, 1],
  ['highland', 'Highland', 'Scotland', 6, 1],
  ['moray', 'Moray', 'Scotland', 7, 1],
  ['aberdeenshire', 'Aberdeenshire', 'Scotland', 8, 1],
  ['argyll-bute', 'Argyll and Bute', 'Scotland', 5, 2],
  ['perth-kinross', 'Perth and Kinross', 'Scotland', 6, 2],
  ['angus-dundee', 'Angus and Dundee', 'Scotland', 7, 2],
  ['stirling-falkirk', 'Stirling and Falkirk', 'Scotland', 5, 3],
  ['fife', 'Fife', 'Scotland', 6, 3],
  ['glasgow-clyde', 'Glasgow and Clyde', 'Scotland', 5, 4],
  ['lothian', 'Edinburgh and the Lothians', 'Scotland', 6, 4],
  ['ayrshire', 'Ayrshire', 'Scotland', 5, 5],
  ['borders', 'Scottish Borders', 'Scotland', 6, 5],
  ['dumfries-galloway', 'Dumfries and Galloway', 'Scotland', 5, 6],
  // Northern Ireland
  ['londonderry', 'County Londonderry', 'Northern Ireland', 2, 5],
  ['antrim', 'County Antrim', 'Northern Ireland', 3, 5],
  ['fermanagh', 'County Fermanagh', 'Northern Ireland', 1, 6],
  ['tyrone', 'County Tyrone', 'Northern Ireland', 2, 6],
  ['down', 'County Down', 'Northern Ireland', 3, 6],
  ['armagh', 'County Armagh', 'Northern Ireland', 2, 7],
  // England, north
  ['northumberland', 'Northumberland', 'England', 7, 5],
  ['tyne-wear', 'Tyne and Wear', 'England', 8, 6],
  ['cumbria', 'Cumbria', 'England', 6, 7],
  ['durham', 'County Durham', 'England', 7, 6],
  ['north-yorkshire', 'North Yorkshire', 'England', 7, 7],
  ['east-riding', 'East Riding of Yorkshire', 'England', 8, 8],
  ['lancashire', 'Lancashire', 'England', 6, 8],
  ['west-yorkshire', 'West Yorkshire', 'England', 7, 8],
  ['merseyside', 'Merseyside', 'England', 5, 9],
  ['greater-manchester', 'Greater Manchester', 'England', 6, 9],
  ['south-yorkshire', 'South Yorkshire', 'England', 7, 9],
  ['lincolnshire', 'Lincolnshire', 'England', 8, 9],
  // Wales
  ['gwynedd', 'Gwynedd and Anglesey', 'Wales', 3, 10],
  ['clwyd', 'Clwyd', 'Wales', 4, 10],
  ['powys', 'Powys', 'Wales', 4, 11],
  ['dyfed', 'Dyfed', 'Wales', 3, 12],
  ['west-glamorgan', 'West Glamorgan', 'Wales', 3, 13],
  ['mid-glamorgan', 'Mid Glamorgan', 'Wales', 4, 13],
  ['south-glamorgan', 'South Glamorgan', 'Wales', 4, 14],
  ['gwent', 'Gwent', 'Wales', 5, 13],
  // England, midlands and east
  ['cheshire', 'Cheshire', 'England', 5, 10],
  ['derbyshire', 'Derbyshire', 'England', 6, 10],
  ['nottinghamshire', 'Nottinghamshire', 'England', 7, 10],
  ['rutland', 'Rutland', 'England', 8, 10],
  ['norfolk', 'Norfolk', 'England', 9, 10],
  ['shropshire', 'Shropshire', 'England', 5, 11],
  ['staffordshire', 'Staffordshire', 'England', 6, 11],
  ['leicestershire', 'Leicestershire', 'England', 7, 11],
  ['cambridgeshire', 'Cambridgeshire', 'England', 8, 11],
  ['suffolk', 'Suffolk', 'England', 9, 11],
  ['herefordshire', 'Herefordshire', 'England', 4, 12],
  ['worcestershire', 'Worcestershire', 'England', 5, 12],
  ['west-midlands', 'West Midlands', 'England', 6, 12],
  ['warwickshire', 'Warwickshire', 'England', 7, 12],
  ['northamptonshire', 'Northamptonshire', 'England', 8, 12],
  ['bedfordshire', 'Bedfordshire', 'England', 9, 12],
  ['essex', 'Essex', 'England', 10, 12],
  // England, south
  ['gloucestershire', 'Gloucestershire', 'England', 6, 13],
  ['oxfordshire', 'Oxfordshire', 'England', 7, 13],
  ['buckinghamshire', 'Buckinghamshire', 'England', 8, 13],
  ['hertfordshire', 'Hertfordshire', 'England', 9, 13],
  ['bristol', 'Bristol', 'England', 5, 14],
  ['wiltshire', 'Wiltshire', 'England', 6, 14],
  ['berkshire', 'Berkshire', 'England', 7, 14],
  ['london', 'Greater London', 'England', 8, 14],
  ['kent', 'Kent', 'England', 9, 14],
  ['devon', 'Devon', 'England', 4, 15],
  ['somerset', 'Somerset', 'England', 5, 15],
  ['dorset', 'Dorset', 'England', 6, 15],
  ['hampshire', 'Hampshire', 'England', 7, 15],
  ['surrey', 'Surrey', 'England', 8, 15],
  ['east-sussex', 'East Sussex', 'England', 9, 15],
  ['cornwall', 'Cornwall', 'England', 3, 16],
  ['isle-of-wight', 'Isle of Wight', 'England', 7, 16],
  ['west-sussex', 'West Sussex', 'England', 8, 16]
].map(([key, name, nation, x, y]) => ({ key, name, nation, x, y }));

const BY_KEY = new Map(COUNTIES.map(c => [c.key, c]));
const countyName = (k) => (BY_KEY.get(k) || {}).name || null;
const isCounty = (k) => BY_KEY.has(k);

// Medium groups for the "variety" spoke.
const THREE_D = ['sculpture', 'ceramics', 'glass', 'textiles', 'wood'];
const GROUP = (m) => THREE_D.includes(m) ? '3d' : ['photography', 'printmaking'].includes(m) ? 'print' : m === 'drawing' ? 'drawing' : m ? 'paint' : null;

// How complete a county's part of the collection is, on six spokes from 0 to 1.
// The targets are what a county needs to answer most hotel briefs on its own.
const TARGETS = { pieces: 20, artists: 8, moods: 6 };
function radar(works) {
  const n = works.length;
  const artists = new Set(works.map(w => w.artistKey)).size;
  const groups = new Set(works.map(w => GROUP(w.medium)).filter(Boolean)).size;
  const moods = new Set(works.flatMap(w => w.moods || [])).size;
  const orig = works.filter(w => (w.offers || []).includes('original')).length, prints = works.filter(w => (w.offers || []).includes('prints')).length;
  const ready = works.filter(w => (w.ready && w.ready.original && w.ready.original.now) || (w.offers || []).includes('prints')).length;
  const cap = (v) => Math.max(0, Math.min(1, v));
  return {
    pieces: cap(n / TARGETS.pieces),
    artists: cap(artists / TARGETS.artists),
    variety: cap(groups / 4),
    moods: cap(moods / TARGETS.moods),
    formats: n ? cap((orig ? 0.5 : 0) + (prints ? 0.5 : 0)) : 0,
    ready: n ? cap(ready / n) : 0
  };
}
const SPOKES = [
  ['pieces', 'Pieces', 'How many pieces of this county are in the collection'],
  ['artists', 'Artists', 'How many different artists have shown it'],
  ['variety', 'Variety', 'Painting, drawing, prints and photography, 3D'],
  ['moods', 'Moods', 'The range of moods hotels can choose from'],
  ['formats', 'Originals and prints', 'Whether both are on offer'],
  ['ready', 'Ready to go', 'Pieces at the gallery or available as prints']
];

module.exports = { COUNTIES, countyName, isCounty, THREE_D, GROUP, radar, SPOKES, TARGETS };
