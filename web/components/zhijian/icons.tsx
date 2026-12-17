const paths = {
  find: 'M20.5 20.5l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  tree: 'M12 19V5 M12 17C12 11 3 12 3 7 M12 17C12 11 21 12 21 7 M3 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 1 0 0 3 M21 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 1 0 0 3 M12 5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 1 0 0 3 M12 22a1.5 1.5 0 1 0 0-3 1.5 1.5 0 1 0 0 3',
  moon: 'M20.5 14A9 9 0 0 1 10 3.5a8 8 0 0 0 10.5 10.5Z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 1 0 0 10M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  eye: 'M1.5 12Q12 -5 22.5 12Q12 29 1.5 12ZM12 15a3 3 0 1 0 0-6 3 3 0 1 0 0 6',
  hidden: 'M3 3l18 18M6 7q-3 2-4.5 5Q8 22 16 18M10 4.8q7-1 12.5 7.2L20 15M10 10a3 3 0 0 0 4 4',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  close: 'M6 6l12 12M18 6 6 18',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  locate: 'M12 20a8 8 0 1 0 0-16 8 8 0 1 0 0 16M12 1v5m0 12v5M1 12h5m12 0h5M12 13a1 1 0 1 0 0-2 1 1 0 1 0 0 2',
  fit: 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  play: 'M6 4v16l13-8Z',
  pause: 'M6 4h3v16H6ZM15 4h3v16h-3Z',
}
export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={name === 'play' || name === 'pause' ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={paths[name]} />
  </svg>
}
