/** Translucent lilac coin-purse charm hanging from the activity panel's top edge. Layered vector, no raster art. */
export function Charm() {
  return (
    <svg className="charm" width="124" height="168" viewBox="0 0 124 168" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="pbody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d3a6e2" stopOpacity=".72"/><stop offset=".6" stopColor="#b080c6" stopOpacity=".56"/><stop offset="1" stopColor="#c99bdb" stopOpacity=".74"/></linearGradient>
        <linearGradient id="pframe" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e6c0ec"/><stop offset=".55" stopColor="#c496d2"/><stop offset="1" stopColor="#9d70b2"/></linearGradient>
        <radialGradient id="pbead" cx=".36" cy=".3" r=".8"><stop offset="0" stopColor="#f1d3f3"/><stop offset=".45" stopColor="#c995d6"/><stop offset="1" stopColor="#85579a"/></radialGradient>
        <linearGradient id="plip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0"/><stop offset="1" stopColor="#f0d2f4" stopOpacity=".38"/></linearGradient>
        <filter id="pglow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="5" stdDeviation="7" floodColor="#a860c8" floodOpacity=".3"/></filter>
      </defs>
      {/* rope loop tied on the panel rim (rim is at svg y=9), link, twin-clasp loop */}
      <g fill="none" strokeLinecap="round">
        <ellipse cx="75" cy="22" rx="9.5" ry="14" stroke="#d2aadf" strokeWidth="3" transform="rotate(8 75 22)"/>
        <ellipse cx="75" cy="22" rx="9.5" ry="14" stroke="#fff" strokeOpacity=".22" strokeWidth=".9" transform="rotate(8 75 22)"/>
        <ellipse cx="70" cy="43" rx="4.6" ry="8" stroke="#c79fd6" strokeWidth="2.6" transform="rotate(10 70 43)"/>
        <path d="M65 51 C 63 55, 61.5 58, 60 61 M71 51 C 72 55, 73 58, 74 61" stroke="#c79fd6" strokeWidth="2.2"/>
      </g>
      <g filter="url(#pglow)">
        <path d="M17 84 C 8 96, 3 110, 5 126 C 8 143, 26 152, 62 153 C 98 153, 117 143, 119 126 C 121 110, 114 96, 105 84 Z" fill="url(#pbody)" stroke="#e5c3ee" strokeOpacity=".5" strokeWidth="1"/>
        <path d="M12 128 C 16 143, 34 148, 62 148 C 90 148, 108 143, 112 128 C 107 140, 90 142, 62 142 C 34 142, 17 140, 12 128 Z" fill="url(#plip)"/>
        <ellipse cx="40" cy="104" rx="22" ry="9" fill="#fff" opacity=".1" transform="rotate(-14 40 104)"/>
        <path d="M12 99 C 9 109, 9 119, 12 129" fill="none" stroke="#fff" strokeOpacity=".3" strokeWidth="2.2" strokeLinecap="round"/>
        <path d="M32 150 C 46 153, 62 153, 80 152" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="1.5" strokeLinecap="round"/>
        {/* arched frame with flared ends */}
        <path d="M13 92 C 14 80, 30 75, 62 75 C 94 75, 110 80, 111 92" fill="none" stroke="url(#pframe)" strokeWidth="8" strokeLinecap="round"/>
        <path d="M18 85 C 28 79, 46 77, 62 77 C 78 77, 96 79, 106 85" fill="none" stroke="#fff" strokeOpacity=".3" strokeWidth="1.6" strokeLinecap="round"/>
      </g>
      {[55, 71].map(cx => (<g key={cx}><circle cx={cx} cy="67" r="7.4" fill="url(#pbead)"/><ellipse cx={cx - 2.2} cy="64.4" rx="2.8" ry="1.7" fill="#fff" opacity=".4" transform={`rotate(-30 ${cx - 2.2} 64.4)`}/></g>))}
      <path d="M52 72 C 53 70, 57 70, 58 72 M68 72 C 69 70, 73 70, 74 72" fill="none" stroke="#a97cb9" strokeWidth="1.5"/>
      <g fill="none" stroke="#f3dff6" strokeOpacity=".8" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
        <path d="M51 120 C 50 123, 47 125, 47 129 C 47 133, 53 135, 62 135 C 71 135, 77 133, 77 129 C 77 125, 74 123, 73 120 Z"/><path d="M52 120 H72"/>
        <circle cx="59.5" cy="116.8" r="1.6" fill="#f3dff6" fillOpacity=".6"/><circle cx="64.5" cy="116.8" r="1.6" fill="#f3dff6" fillOpacity=".6"/>
      </g>
    </svg>
  )
}
