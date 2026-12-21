'use strict';

// Each drawing is 120 units high. Keep its subject inside the central 280 units for the
// picker, and continue the landscape to either side for the wide strip above the site: wide()
// carries it on across an ultra-wide window, while what is drawn outside it appears once.
// Far enough to each side for a window 5,120 pixels wide.
const REACH = 2800;

function makeScene(name, slot) {
  const gradient = (id, ...colors) => `<linearGradient id="${id}" x2="0" y2="1">${colors.map((color, i) =>
    `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join('')}</linearGradient>`;
  const sky = (...colors) => `${gradient('sky', ...colors)}<path fill="url(#sky)" d="M${-REACH} 0H${REACH}V120H${-REACH}Z"/>`;
  // Land drawn out to `edge` on both sides goes on in mirrored copies, which always meet it.
  // Put a moving group around wide(), not inside: copies don't keep time with their original.
  // They overlap by over a pixel, so no line shows; see-through land needs a hair instead.
  let lands = 0;
  const wide = (edge, land, overlap = 1.5) => {
    if (slot === 'sample') return land;
    const id = `land-${lands++}`;
    const sides = Math.ceil((REACH / edge - 1) / 2);
    const copies = Array.from({ length: sides * 2 + 1 }, (_, i) => i - sides).filter(Boolean);
    return `<clipPath id="${id}-edge"><path d="M${-edge - overlap}-60H${edge + overlap}V180H${-edge - overlap}Z"/></clipPath>
      <g id="${id}" clip-path="url(#${id}-edge)">${land}</g>
      ${copies.map(i => `<use href="#${id}" transform="translate(${2 * edge * i} 0)${i % 2 ? ' scale(-1 1)' : ''}"/>`).join('')}`;
  };
  const glow = (x, y, radius, color) => `<radialGradient id="glow"><stop stop-color="${color}"/>
    <stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>
    <circle cx="${x}" cy="${y}" r="${radius}" fill="url(#glow)"/>`;
  const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join('');
  const stars = () => `<g fill="white">
    ${wide(498, repeat(125, i => `<circle cx="${(i * 263) % 997 - 498}" cy="${(i * i * 17 + 13 * i) % 99}" r="${i % 4 ? .7 : 1.1}" opacity="${.36 + (i % 6) / 10}"/>`))}
    <g class="twinkle">${wide(498, repeat(15, i => `<path transform="translate(${i * 62 - 453} ${(i * 37) % 68 + 11})" d="M0-4 1-1 4 0 1 1 0 4-1 1-4 0-1-1Z"/>`))}</g>
    </g>`;
  const birds = `<g class="breeze" fill="none" stroke="#483559" stroke-width="1.7">
    <path d="M-94 41q6-1 10 4 2-6 9-7m-3-12q4-1 7 3 2-4 6-5m-5 23q5-1 7 3 2-5 7-6"/></g>`;
  const pines = (color, y, scale) => wide(600, `<g fill="${color}" transform="translate(0 ${y}) scale(${scale})">
    ${repeat(114, i => {
      const x = i * 9 - 510;
      const h = (12 + (i * 13) % 21) * (.8 - .45 * Math.cos(x / 30));
      return `<path transform="translate(${x} 0) scale(1 ${h / 30})" d="M0-30 4-18 2-18 6-9 3-10 8 0H-8L-3-10-6-9-2-18-4-18Z"/>`;
    })}</g>`);

  let drawing;
  switch (name) {
    case 'aurora':
      drawing = `${sky('#090f31', '#173565', '#169b9e')}${stars()}
        <linearGradient id="curtain" x2="0" y2="1">
          <stop stop-color="#30e8db" stop-opacity="0"/><stop offset=".46" stop-color="#27eecc" stop-opacity=".16"/>
          <stop offset=".81" stop-color="#54ffd2" stop-opacity=".87"/><stop offset="1" stop-color="#acfca2"/>
        </linearGradient>
        <linearGradient id="violet" x2="0" y2="1">
          <stop stop-color="#975bff" stop-opacity="0"/><stop offset="1" stop-color="#ab86ff"/>
        </linearGradient>
        <g class="ribbon-back" fill="url(#violet)">${wide(560, `
          <path opacity=".8" d="M-700-40H700V45Q330-10 186 50T-4 34Q-60-12-156 42T-700 12Z"/>
          <path opacity=".35" d="M-700-40H700V42Q330-10 186 39T-12 29Q-60-18-150 31T-700 0Z"/>`, .15)}
        </g>
        <g class="ribbon" fill="url(#curtain)">${wide(560, `
          <path d="M-700-30H700V32Q472 92 322 30T126 46C54 101 70-11-40 48S-92 12-231 46T-700 31Z"/>
          <path opacity=".42" d="M-700-50H700V22Q472 72 322 22T111 39C54 85 70-23-42 39S-92 0-231 36T-700 21Z"/>`, .15)}
        </g>
        ${glow(12, 74, 63, '#81eddf')}
        ${wide(660, `<path fill="#266481" d="M-680 96-260 67-178 76-125 49-72 90-26 75-8 83 41 59 85 81 133 50 179 77 295 55 410 88 680 69V120H-680Z"/>
        <path fill="#7ca9bc" d="M-125 49-99 69-114 63-113 67-123 58-132 60ZM41 59 18 70 33 66 37 68ZM133 50 110 65 130 57 134 63Z"/>
        <path fill="#173557" d="M-680 92-250 73-170 80-123 96-81 68-41 98 26 92 106 60 148 89 253 66 353 98 680 70V120H-680Z"/>
        <path fill="#102945" d="M-700 110Q-232 51-75 103T220 76L700 96V120H-700Z"/>`)}
        ${pines('#0a1a30', 120, 1.24)}`;
      break;
    case 'sunrise':
      drawing = `${sky('#e393a4', '#ffba89', '#ffe599', '#ffd0a4')}
        ${glow(15, 64, 105, '#fff5a9')}<circle cx="15" cy="64" r="29" fill="#fff9d3"/>
        <g class="clouds" fill="#fff0d6" opacity=".68">${wide(640, `
          <path d="M-315 32h200q24-21 39-7 26-4 31 7h36m40 13h38q15-16 29-10 18-18 41 4l71 6m-268 6h30l24 3h-110Z"/>
          <path d="M-130 38h37m135 12h77M-25 26h23" stroke="#fff4ca" stroke-width="2"/>`)}
        </g>
        ${wide(660, `${gradient('ridge', '#dd6c5c', '#ffc180')}
        <path fill="url(#ridge)" d="M-680 65-312 34-203 73-116 49-65 76-36 62 4 80 27 76 64 62 92 70 150 37 230 63 320 42 680 88V120H-680Z"/>
        <path fill="#d56b68" d="M-680 91Q-390 23-252 82T-99 70L-25 89 45 84 114 59 170 82 300 52 680 90V120H-680Z"/>
        ${gradient('lake', '#ffe0a6', '#ee8881')}<path fill="url(#lake)" d="M-680 83H680V120H-680Z"/>`)}
        <path class="gleam" stroke="#fff6c0" stroke-width="2" d="M-5 84h44m-39 4h25m-15 4h31m-46 4h27m-21 6h35m-20 6h27"/>
        <path stroke="#ffe2ac" d="M-51 89h38m51 0h24M-34 98h18m44-1h22m-66 6h12m35 7h6"/>
        ${wide(660, `<path fill="#914964" d="M-680 86-183 47-97 81-52 87-24 94H-680ZM680 112 272 52 115 76 56 96H680Z"/>
        ${gradient('headland', '#a74a5b', '#522c56')}
        <path fill="url(#headland)" d="M-680 120V86L-198 55-62 101 57 120ZM680 74 240 60 104 85 23 120H680Z"/>`)}${birds}`;
      break;
    case 'tide':
      drawing = `${sky('#5cc5ed', '#bcedfb', '#fffae6')}
        ${glow(68, 32, 58, '#fff8d5')}<circle cx="68" cy="32" r="17" fill="#fff3b5"/>
        <g class="clouds" fill="#fff" opacity=".8">${wide(640, `
          <path d="M-305 40h161a17 17 0 0 1 21-9q13-29 36-5 17-6 26 11l54 3zm341 7h44q5-8 15-9 14-24 29-7 14-9 29 12l160 4Z"/>`)}
        </g>
        ${wide(660, `<path fill="#77c6d6" d="M-680 71-244 32-102 69-82 57-41 71 3 78 44 72 104 49 151 68 275 37 680 58V120H-680Z"/>`)}
        <path fill="#229bbd" d="M${-REACH} 77H${REACH}V120H${-REACH}Z"/>
        <g class="sail">
          <path d="M2 75V18" stroke="#285073" stroke-width="2"/><path d="M-4 22Q-39 58-39 69L-3 66Z" fill="#fff"/>
          <path d="M7 28 35 66H7Z" fill="#ff9254"/><path d="M7 28Q18 50 17 66H7Z" fill="#ed5138"/>
          <path d="M-4 22Q-28 57-25 68L-39 69Q-39 58-4 22Z" fill="#dcf1fa"/>
          <path d="M-35 72H40L27 84H-23Z" fill="#183b64"/>
          <path d="M-5 18H-21L-5 25Z" fill="#f34b35"/>
        </g>
        ${['#b0fbef', '#21c8cb', '#1287b7', '#13518b'].map((color, i) =>
          `<path class="wave${i % 2 ? ' reverse' : ''}" transform="translate(0 ${80 + 10 * i})" fill="${color}"
          d="M-3060 0${'q30-10 60 0t60 0'.repeat(51)}v60H-3060Z"/>`).join('')}
        <g class="gleam" stroke="#a8f6f3" stroke-width="1.7">${wide(330, '<path d="M-118 90h10m41 13h22m-11-4h9m59-3h9m25-10h18m28 17h8m5 0h5"/>')}</g>
        ${birds}`;
      break;
    case 'blossom':
      drawing = `${sky('#efb5d0', '#ffebdf', '#fff5d7')}
        <circle cx="41" cy="51" r="25" fill="#fa7994"/>
        ${gradient('peak', '#94669d', '#e4bad5', '#fff1d6')}
        <path fill="url(#peak)" d="M-600 97-249 61-114 88-43 57-18 35H-4L16 57 70 87 153 66 220 83 600 63 860 98V120H-600Z"/>
        <path fill="#fff5f3" d="M-43 57-18 35H-4L16 57 0 51 3 58-12 49-23 58-22 52Z"/>
        ${wide(590, '<path fill="#936996" d="M-600 87Q-272 28-131 79T104 69T312 74L600 75V120H-600Z"/>')}
        ${gradient('pond', '#ffd5d9', '#d689bd')}<path fill="url(#pond)" d="M${-REACH} 94H${REACH}V120H${-REACH}Z"/>
        <path stroke="#ffe0e6" stroke-width="2" d="M-46 98h43m-19 6h57m-21 7h56m-154 4h39M9 99h26"/>
        <g fill="#553756" transform="translate(87 44)">
          <path d="M-10 50V21H10V50M-1 12 0-10 1 12"/>
          ${repeat(3, i => `<path transform="translate(0 ${i * 12}) scale(${.8 + i * .15})" d="M0 7Q-10 17-24 15L-16 20H16L24 15Q10 17 0 7"/>`)}
          <path d="M-7 17H7V26H-7Z"/><path stroke="#ffb3a6" stroke-width="2" d="M-4 18h3m2 0h3m-10 13h4m4 0h4m-12 12h4m4 0h4"/>
        </g>
        ${wide(680, '<path fill="#553756" d="M-700 69Q-380 10-92 96L-26 120H-700ZM700 56Q420 50 75 92L8 120H700Z"/>')}
        ${wide(640, `<path fill="#6b3a5c" d="M-436 120Q-398 66-320 50L-80-15-32 8 12 4-34 13-77 5-128 27-93 31-30 20-91 37-149 32-320 82Q-366 92-384 120Z"/>
        ${repeat(40, i => {
          const x = i * 53 % 203 - 182;
          const y = ((i * i * 17) % 47) - 15 - x * .09;
          return `<g transform="translate(${x} ${y}) scale(${.6 + i % 6 / 10})" fill="${['#ef699b','#ffabc9','#fff1f4','#ff87ae'][i%4]}">
            ${repeat(5, j => `<ellipse cy="-5" rx="4.7" ry="6" transform="rotate(${72*j})"/>`)}<circle r="2.5" fill="#ed638e"/></g>`;
        })}`)}
        ${wide(400, `<g class="petals">${repeat(24, i => `<path class="petal" fill="${i % 2 ? '#ff7da8' : '#fff6f4'}" d="M${(i * 71) % 560 - 320} ${(i * 41) % 116}q4-8 10-4-3 7-10 4"/>`)}</g>`)}`;
      break;
    case 'city':
      drawing = `${sky('#30235e', '#8c52b0', '#fd8c99', '#fb9d90')}${stars()}
        ${glow(35, 42, 70, '#ffaf98')}<circle cx="35" cy="42" r="21" fill="#ffe1ae"/>
        <g class="clouds" stroke="#f89dc6" stroke-width="2" opacity=".65">${wide(420, '<path d="M-168 32h73m-64 5h31M3 48h62m-18-5h58"/>')}</g>
        ${wide(541, repeat(50, i => `<rect x="${i * 22 - 541}" y="${60 + (i * 19) % 25}" width="24" height="40" fill="#774588"/>`))}
        <path fill="#37265d" d="M-38 110V41H-32V29H-27L-25 8-23 29H-18V41H-12V110Z"/>
        <path stroke="#ff89be" d="M-30 37h10m-10-4h10m-5-16v10"/>
        <circle class="twinkle" fill="#fe6177" cx="-25" cy="9" r="1.7"/>
        ${gradient('tower', '#573576', '#21173f')}
        ${wide(464, repeat(41, i => {
          const x = i * 23 - 464;
          const y = 45 + (i * i * 17 + i * 19) % 41;
          return `<g transform="translate(${x} ${y})"><path fill="${i%2 ? '#221c47' : 'url(#tower)'}" d="M0 70V0H24V70Z"/>
            <path fill="#593681" d="M0 70V0H5V70Z"/><path stroke="#ff8ea5" d="M0 1H23"/>
            <path class="${i%2 ? 'twinkle' : ''}" stroke="${i%3 ? '#fd9db1' : '#9ce1ff'}" stroke-width="2" d="M9 7h2m4 0h2m0 6h3m-11 0h2m0 6h2m-4 6h2m4 0h2m-2 7h4m-10 6h6"/></g>`;
        }))}
        ${wide(610, '<path fill="#171735" d="M-620 86H-123V67H-97V92H-40V84H-19V94H65V79H85V88H145V68H168V90H620V120H-620Z"/>')}
        ${gradient('river', '#714383', '#191733')}<path fill="url(#river)" d="M${-REACH} 100H${REACH}V120H${-REACH}Z"/>
        <g class="gleam" stroke-width="2">${wide(320, repeat(56, i => `<path stroke="${i%2 ? '#ff99b1' : '#9383ff'}" d="M${(i * 73)%624 - 312} ${102 + i * 7%18}h${i%12 + 2}"/>`))}</g>`;
      break;
    case 'orbit':
      drawing = `${sky('#0d1138', '#282863', '#554a97')}${glow(5, 58, 133, '#8366dc')}${stars()}
        <linearGradient id="trail"><stop stop-color="#fff"/><stop offset="1" stop-color="#91eaff" stop-opacity="0"/></linearGradient>
        <path class="meteor" stroke="url(#trail)" stroke-width="1.6" d="M123 7 92 24"/>
        <radialGradient id="planet" cx=".29" cy=".12" r=".9">
          <stop stop-color="#fff6ce"/><stop offset=".27" stop-color="#ffb383"/>
          <stop offset=".56" stop-color="#f0718e"/><stop offset=".8" stop-color="#763685"/>
          <stop offset=".96" stop-color="#321f65"/><stop offset="1" stop-color="#7357a9"/>
        </radialGradient>
        <radialGradient id="moon" cx=".27" cy=".24" r=".81">
          <stop stop-color="#effaff"/><stop offset=".5" stop-color="#75b9fd"/><stop offset="1" stop-color="#362780"/>
        </radialGradient>
        <linearGradient id="ice"><stop stop-color="#ad8cf7"/><stop offset=".4" stop-color="#edfbff"/>
          <stop offset=".75" stop-color="#77e3ff"/><stop offset="1" stop-color="#a68fff"/></linearGradient>
        <g class="planet">
          <g transform="translate(0 60) rotate(-17)">
            <ellipse rx="90" ry="14" fill="none" stroke="#8a9fe4" stroke-width="8"/>
            <ellipse rx="99" ry="18" fill="none" stroke="#b4baff" opacity=".65"/>
            <circle r="39" fill="url(#planet)"/>
            <path d="M-33-20Q-4-11 33-20M-38-8Q0 1 38-8M-30 24Q0 30 30 24" stroke="#ffceaf" stroke-width="3" opacity=".25"/>
            <path d="M-37-13Q0-4 37-13M-38 2Q0 11 38 2" stroke="#fffadd" opacity=".36"/>
            <path d="M-32 18Q6 30 33 17" stroke="#180d4e" stroke-width="6" opacity=".52"/>
            <path d="M-90 0A90 14 0 0 0 90 0" stroke="url(#ice)" stroke-width="7"/>
            <path d="M-99 0A99 18 0 0 0 99 0" stroke="#c6dfff" opacity=".8"/>
            <path d="M-81 0A81 9 0 0 0 81 0" stroke="#dbcaff" opacity=".7" stroke-width="1.5"/>
          </g>
          <circle cx="105" cy="77" r="11" fill="url(#moon)"/><circle cx="-100" cy="31" r="6" fill="url(#planet)"/>
        </g>`;
      break;
    default: return null;
  }
  // Only the built-in drawings above supply SVG. Namespace their paint servers so the
  // preview and the header can appear together, even when one of them is hidden.
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '-140 0 280 120');
  if (slot === 'sample') svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  const prefix = `${slot}-${name}-`;
  svg.innerHTML = drawing.replaceAll('id="', `id="${prefix}`).replaceAll('url(#', `url(#${prefix}`).replaceAll('href="#', `href="#${prefix}`);
  return svg;
}
