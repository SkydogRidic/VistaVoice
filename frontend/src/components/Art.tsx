const paths = {
  home: 'M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10',
  chat: 'M21 11.5a9 8.5 0 0 1-12.5 8L3 21l1.4-5A9 8.5 0 1 1 21 11.5ZM8 10h8M8 14h5',
  route: 'M8 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 0h9a3 3 0 1 1 0 6H7a3 3 0 1 0 0 6h9m5 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  down: 'm6 9 6 6 6-6', arrow: 'M4 12h16m-6-6 6 6-6 6', go: 'M6 18 18 6M7 6h11v11',
  explore: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-6-4-3 5-5 3 3-5Z',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0',
  camera: 'M4 7h3l2-2h6l2 2h3v12H4Zm8 2a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z',
  mic: 'M9 5a3 3 0 1 1 6 0v6a3 3 0 0 1-6 0Zm-4 6a7 7 0 0 0 14 0m-7 7v4m-3 0h6',
  send: 'm3 10 18-7-7 18-3-8-8-3Zm8 3L21 3',
  sound: 'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8m3-11q7 7 0 14',
  stop: 'M5 5h14v14H5Z', replay: 'M3 10a9 9 0 1 1 1 7M3 5v5h5m3-1 4 3-4 3Z',
  refresh: 'M3 10a9 9 0 0 1 16-4l2 3m0-5v5h-5M21 14a9 9 0 0 1-16 4l-2-3m0 5v-5h5',
  lotus: 'M12 19C5 13 9 7 12 3c3 4 7 10 0 16Zm-4-9L3 8q0 11 9 11 9 0 9-11l-5 2M2 20q5 2 10-1 5 3 10 1',
  mountain: 'M2 19 10 5l8 14H2Zm12-7 3-4 5 11h-4M7 11l3 2 3-2',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  book: 'M12 6q-4-3-10-1v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  menu: 'M3 5h18M3 12h18M3 19h18', chart: 'M4 3v17h17M9 15V9m5 6V5m5 10v-4',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
  grid: 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z',
  panel: 'M3 4h18v16H3Zm6 0v16', ticket: 'M2 6h20v4a2 2 0 1 0 0 4v4H2v-4a2 2 0 1 0 0-4Zm13 0v2m0 3v2m0 3v2',
};

export type IconName = keyof typeof paths;
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function MountainMark() {
  return <svg className="mountain-mark" viewBox="0 0 56 56" fill="none" aria-hidden="true">
    <circle cx="28" cy="28" r="25" stroke="currentColor" strokeWidth="1.5"/>
    <circle cx="35" cy="17" r="5" fill="#C5A46D"/>
    <path fill="currentColor" d="M4 34Q13 32 23 13q2 9 13 19-10-4-14-11Q17 33 6 38Zm19 1q13-3 20-13 1 6 9 11l-2 5q-6-3-8-10-7 8-19 7ZM9 40q11-5 24-2t16 1q-5 5-18 2T9 40Zm6 5q10-4 24 0-10 2-24 0Z"/>
  </svg>;
}

export function Brand() {
  return <span className="guide-brand"><MountainMark/><span>灵山智游<small>LINGSHAN GUIDE</small></span></span>;
}
