/** Satin folds behind the glass: soft ribbons plus thin sheen lines. Pure vector, themeable via CSS variables. */
const RIBBONS: { d: string; w: number; o: number; c?: 'a' | 'b' | 'c' }[] = [
  { d: 'M-20 118 C 60 86 150 50 250 22 S 330 -6 380 -20', w: 46, o: .9 },
  { d: 'M-24 300 C 18 330 34 400 14 470 S -10 560 -30 590', w: 44, o: .85 },
  { d: 'M140 24 C 260 12 400 22 560 12', w: 54, o: .5 },
  { d: 'M-30 640 C 60 690 170 734 330 786', w: 54, o: .85 },
  { d: 'M520 70 C 650 60 780 70 900 38 S 1080 8 1200 -14', w: 52, o: .4, c: 'b' },
  { d: 'M820 790 C 910 740 1010 706 1100 690 S 1180 664 1230 640', w: 80, o: .95 },
  { d: 'M840 520 C 940 500 1040 470 1190 420', w: 60, o: .3, c: 'c' },
  { d: 'M300 790 C 420 770 540 780 690 790', w: 40, o: .35, c: 'b' }
]
const LINES = ['M-20 108 C 60 76 150 40 250 12 S 330 -16 380 -30', 'M830 782 C 920 734 1010 700 1100 684 S 1180 658 1230 634', 'M530 62 C 660 52 790 62 910 30 S 1080 0 1200 -22', 'M1000 770 C 1050 726 1110 706 1190 704', 'M-30 632 C 60 682 170 726 330 778']
import { useEffect, useState } from 'react'
export function Background({ active }: { active: boolean }) {
  const [photo, setPhoto] = useState<string | null>(null)
  useEffect(() => {
    if (!active) { setPhoto(null); return }
    const load = () => void window.slint.getBackground().then(setPhoto).catch(() => setPhoto(null))
    load(); window.addEventListener('slint-bg', load); return () => window.removeEventListener('slint-bg', load)
  }, [active])
  return (
    <>
    {photo && <div className="bg-photo" aria-hidden="true" style={{ backgroundImage: `url(${photo})` }}/>}
    <svg className="bg-folds" style={photo ? { opacity: 0.3 } : undefined} viewBox="0 0 1164 759" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <radialGradient id="fm" cx=".45" cy=".45" r=".85"><stop offset="0" stopColor="var(--fold-mid)"/><stop offset="1" stopColor="var(--fold-base)"/></radialGradient>
        <filter id="fb1" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="15"/></filter>
        <filter id="fb2" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="2.4"/></filter>
      </defs>
      <rect width="1164" height="759" fill="url(#fm)"/>
      <g style={{ opacity: 'var(--folds)' }} fill="none" strokeLinecap="round">
        <g filter="url(#fb1)">{RIBBONS.map((r, i) => <path key={i} d={r.d} stroke={`var(--fold-${r.c ?? 'a'})`} strokeWidth={r.w} opacity={r.o}/>)}</g>
        <g filter="url(#fb2)" stroke="var(--fold-sheen)" strokeWidth="1.4" opacity=".5">{LINES.map((d, i) => <path key={i} d={d}/>)}</g>
      </g>
    </svg>
    </>
  )
}
