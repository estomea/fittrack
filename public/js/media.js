// FitTrack — media.js
// Exercise animations from the Gym visual library (© Gym visual — https://gymvisual.com/),
// as redistributed in the open exercises-dataset (180×180 GIF + JPG thumbnail per exercise).
// Files are loaded from the internet on demand and kept by the service worker for offline use.
// Exercises without an entry fall back to FitTrack's own animated figure.

export const MEDIA_ATTRIBUTION = '© Gym visual';
export const MEDIA_ATTRIBUTION_URL = 'https://gymvisual.com/';
export const MEDIA_HOST = 'https://raw.githubusercontent.com';
const BASE = `${MEDIA_HOST}/hasaneyldrm/exercises-dataset/7455efae41b330c265e7cd4b78dfa848e7ce5ebd`;

/** FitTrack exercise id → media file stem ("0001-2gPfomN"). */
export const MEDIA = Object.freeze({
  'db-bench-flat': '0289-SpYC0Kp',
  'db-bench-30': '0314-ns0SIbU',
  'db-bench-45': '0314-ns0SIbU',
  'db-bench-decline': '0301-DwhEmmE',
  'db-fly-flat': '0308-yz9nUhF',
  'db-fly-incline': '0319-ESOd5Pl',
  'db-press-squeeze': '0352-pP8wP2P',
  'db-pullover-chest': '0375-9XjtHvS',
  'db-row-one': '0292-C0MA9bC',
  'db-row-two': '0293-BJ0Hz5L',
  'db-row-seal': '0327-7vG5o25',
  'db-shrug-stand': '0406-NJzBsGJ',
  'db-shrug-incline': '0329-JymLInS',
  'db-rear-fly-rhomb': '0383-EAs3xL9',
  'db-pullover-lats': '0433-i8BdLTK',
  'db-row-kroc': '0292-C0MA9bC',
  'db-press-seated': '0405-znQUdHY',
  'db-press-standing': '0426-A6wtbuL',
  'db-arnold': '2137-Xy4jlWA',
  'db-lateral-stand': '0334-DsgkuIt',
  'db-lateral-seated': '0396-hxyTtWj',
  'db-lateral-lean': '0356-Yg7MJAT',
  'db-front-raise': '0310-3eGE2JC',
  'db-rear-fly': '0378-8DiFDVA',
  'db-upright-row': '0437-ainizkb',
  'db-press-one': '0361-84RyJf8',
  'db-rdl': '1459-rR0LJzx',
  'db-rdl-single': '1757-gKozT8X',
  'db-bulgarian': '0410-qx4fgX7',
  'db-goblet': '1760-yn8yg1r',
  'db-squat': '0413-HsvHqgf',
  'db-lunge': '0336-RRWFUcw',
  'db-lunge-reverse': '0381-SSsBDwB',
  'db-step-up': '0431-aXtJhlg',
  'db-glute-bridge': '1409-qKBpF7I',
  'db-calf-raise': '0417-dPmaUaU',
  'db-lunge-walk': '1460-IZVHb27',
  'db-curl-supinated': '0294-NbVPDMW',
  'db-curl-incline': '0318-ae9UoXQ',
  'db-hammer': '0313-slDvUAU',
  'db-concentration': '0297-gvsWLQw',
  'db-preacher': '0372-jivWf8n',
  'db-zottman': '0439-kXaIn5A',
  'db-wrist-curl': '0401-2dImyQ8',
  'db-french-lying': '0351-mpKZGWz',
  'db-overhead-two': '2188-kont8Ut',
  'db-overhead-one': '0362-nAuHPcD',
  'db-kickback': '0333-W6PxUkg',
  'db-press-close': '1731-7jGOBF3',
  'db-tate': '0436-s5PdDyY',
  'db-russian-twist': '0846-fZFZ704',
  'db-crunch': '0832-s8nrDXF',
  'db-side-bend': '0407-IpONWYv',
  'db-carry': '2133-qPEzJjA',
  'db-crunch-decline': '0277-9Ap7miY',
  'm-pec-deck': '0596-v3xmPAR',
  'm-pec-deck-rear': '0602-myfUsKf',
  'm-hammer-press': '0577-T0yTjgW',
  'm-hammer-row': '1350-7I6LNUG',
  'm-smith-press': '0748-trqKQv2',
  'm-smith-squat': '0770-jFtipLl',
  'm-cross-high': '0155-0CXGHya',
  'm-cross-low': '0179-FVmZVhk',
  'm-pulldown': '0150-eYnzaCm',
  'm-row-seated': '0861-fUBheHs',
  'm-leg-ext': '0585-my33uHU',
  'm-leg-curl': '0586-17lJ1kr',
  'm-leg-press': '0739-10Z2DXU',
  'm-pushdown': '0200-dU605di',
  'm-cable-curl': '0868-G08RZcQ',
  'm-cable-lateral': '0192-wEulIzp',
  'bb-bench': '0025-EIeI8Vf',
  'bb-bench-incline': '0047-3TZduzM',
  'bb-squat': '0043-qXTaZnJ',
  'bb-deadlift': '0032-ila4NZS',
  'bb-rdl': '0085-wQ2c4XD',
  'bb-ohp': '1457-Kyd9Rz5',
  'bb-row': '0027-eZyBC3j',
  'bb-curl': '0031-25GPyDY',
  'bb-hip-thrust': '1409-qKBpF7I',
  'bw-pullup': '0652-lBDjFxJ',
  'bw-pushup': '0662-I4hDWkc',
  'bw-dip': '0251-9WTm7dq',
  'bw-side-plank': '0705-RKjH6Lt',
  'bw-leg-raise-hang': '0472-I3tsCnC',
  'bw-hyper': '0489-zhMwOwE',
  'bw-row-inverted': '0499-bZGHsAZ',
  'bw-pushup-handles': '0662-I4hDWkc',
  'bw-pushup-wide': '1311-JmMVpR3',
  'bw-pushup-diamond': '0283-soIB2rj',
  'bw-pushup-decline': '0279-i5cEhka',
  'bw-pushup-incline': '0493-B1EVP9F',
  'bw-pushup-pause': '0662-I4hDWkc',
  'bw-squat-jump': '0514-LIlE5Tn',
  'bw-lunge': '3470-kMzUs9Y',
  'bw-bulgarian': '2368-9E25EOx',
  'bw-glute-bridge': '3013-u0cNiij',
  'bw-glute-bridge-single': '3645-rmEukuS',
  'bw-calf-single': '1387-0jp9Rlz',
  'bw-crunch': '0274-TFqbd8t',
  'bw-leg-raise': '0620-WhuFnR7',
  'bw-mountain-climber': '0630-RJgzwny',
  'bw-bicycle': '0003-1ZFqTDN',
  'bw-v-up': '0507-mbkgB44',
  'db-spider': '0374-mwpPcr1',
  'm-face-pull': '0233-ZfyAGhK',
  'db-t-row': '0606-aaXr7ld',
  'bw-plank': '2135-VBAWRPG',
  'bw-wall-sit': '0624-sVQCCeG',
  'bw-pushup-pike': '3662-XPUDTt7',
  'db-leg-raise': '0620-WhuFnR7',
  // v1.6: gym machines, blocks and cardio
  'm-chest-press': '0577-T0yTjgW',
  'm-hammer-incline': '1299-jHAnWmT',
  'm-smith-incline-30': '0757-5v7KYld',
  'm-smith-incline-45': '0757-5v7KYld',
  'm-cross-mid': '0188-xLYSdtg',
  'm-pulldown-v': '2616-4c9BhzB',
  'm-pulldown-rev': '0245-xBYcQHj',
  'm-straight-pulldown': '0238-x69MAlq',
  'm-rope-pullover': '0237-DT14T9T',
  'm-hammer-row-one': '1313-oROuvrX',
  'm-tbar-row': '0606-aaXr7ld',
  'm-assisted-pullup': '0017-kiJ4Z2K',
  'm-hyper-roman': '0489-zhMwOwE',
  'm-row-one-cable': '0214-vpp9Ku2',
  'm-leg-press-wide': '0740-tj41Nu6',
  'm-hack-squat': '0743-Qa55kX1',
  'm-leg-curl-seated': '0599-Zg3XY7P',
  'm-leg-curl-standing': '0582-nnmCTLN',
  'm-adductor': '0598-oHsrypV',
  'm-abductor': '0597-CHpahtl',
  'm-glute-kickback': '2286-OPqShYN',
  'm-cable-kickback': '0228-Kpajagk',
  'm-calf-standing': '0605-ykUOVze',
  'm-calf-seated': '0594-bOOdeyc',
  'm-leg-press-calf': '1391-ykHcWme',
  'm-hip-thrust': '0756-CqhoytW',
  'm-shoulder-press': '0603-67n3r98',
  'm-smith-ohp': '0765-xUwnBMT',
  'm-lateral-machine': '0584-dRTfGZT',
  'm-cable-front-raise': '0162-u2X71Np',
  'm-cable-upright-row': '0246-cALKspW',
  'm-preacher-machine': '0592-b6hQYMb',
  'm-rope-hammer': '0165-HPlPoQA',
  'm-cable-curl-high': '1636-wDUqY2u',
  'm-pushdown-bar': '0201-3ZflifB',
  'm-pushdown-v': '0241-gAwDzB3',
  'm-cable-overhead-ext': '0194-2IxROQ1',
  'm-assisted-dip': '0019-J60bN17',
  'm-cable-crunch': '0175-WW95auq',
  'm-ab-machine': '1452-Wgaz7pm',
  'm-captain-chair': '2963-weoDEpH',
  'm-cable-woodchop': '0862-fhZQPlV',
  'c-treadmill-run': '0684-y5p0H8a',
  'c-treadmill-incline': '3666-rjiM4L3',
  'c-treadmill-intervals': '0684-y5p0H8a',
  'c-run-outdoor': '0685-oLrKqDH',
  'c-bike': '2138-H1PESYI',
  'c-elliptical': '2141-rjtuP6X',
  'c-stairs': '2311-j9Q5crt',
  'c-jump-rope': '2612-e1e76I2',
  'm-back-ext': '0573-rUXfn3R',
  'm-pulldown-one': '3563-U5INZY6',
  'm-smith-split': '0768-wWFspEi',
  'm-pullthrough': '0196-OM46QHm',
  'm-smith-shrug': '0767-OUQ0ZyW',
  'm-cable-kickback-tri': '1728-vvNjDJS',
  'c-jog': '0685-oLrKqDH',
  'c-sprint': '0685-oLrKqDH',
});

const STEM_RE = /^\d{4}-[A-Za-z0-9]{7}$/;

// Exercises missing from the animation library: start/end photos from free-exercise-db
// (public domain, github.com/yuhonas/free-exercise-db), bundled with the app and shown as
// a looping cross-fade. They work offline from the first launch.
export const PHOTO_ATTRIBUTION = 'Фото: free-exercise-db (суспільне надбання)';
export const PHOTO_ATTRIBUTION_URL = 'https://github.com/yuhonas/free-exercise-db';
export const PHOTO_PAIRS = Object.freeze(['bw-squat', 'bw-squat-sumo', 'db-floor-press', 'db-woodchop', 'c-rower', 'c-walk']);

/**
 * Media for an exercise, or null when there is none:
 *   { kind: 'gif', gif, jpg }        — library animation (loaded from the internet, cached)
 *   { kind: 'frames', frames, jpg }  — two bundled photos shown as a cross-fade
 */
export function exerciseMedia(id) {
  if (typeof id !== 'string') return null;
  if (PHOTO_PAIRS.includes(id)) {
    const frames = [`./media/fedb/${id}-0.jpg`, `./media/fedb/${id}-1.jpg`];
    return { kind: 'frames', frames, jpg: frames[0] };
  }
  const stem = Object.prototype.hasOwnProperty.call(MEDIA, id) ? MEDIA[id] : null;
  if (!stem || !STEM_RE.test(stem)) return null;
  return { kind: 'gif', gif: `${BASE}/videos/${stem}.gif`, jpg: `${BASE}/images/${stem}.jpg` };
}

/** Every animation URL (for «save for offline»). */
export function allMediaUrls() {
  return [...new Set(Object.values(MEDIA))].filter((s) => STEM_RE.test(s))
    .flatMap((s) => [`${BASE}/videos/${s}.gif`, `${BASE}/images/${s}.jpg`]);
}
