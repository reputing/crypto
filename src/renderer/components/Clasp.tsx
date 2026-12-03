/**
 * The clasp is part of the panel's silhouette: the rim lifts on both sides, curves into two glossy
 * beads and returns. One SVG anchored to the rim. svg origin = panel (left:388, top:-35); rim at svg y=35.5.
 */
export function Clasp() {
  return (
    <svg className="clasp" width="120" height="56" viewBox="0 0 120 56" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="bead" cx=".38" cy=".32" r=".78"><stop offset="0" stopColor="#ecc8ee"/><stop offset=".35" stopColor="#c996cd"/><stop offset=".78" stopColor="#9d68a3"/><stop offset="1" stopColor="#74467c"/></radialGradient>
        <linearGradient id="tube" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#efc6ee"/><stop offset=".5" stopColor="#d49fd6"/><stop offset="1" stopColor="#9e68a6"/></linearGradient>
        <filter id="cglow" x="-30%" y="-400%" width="160%" height="900%"><feGaussianBlur stdDeviation="2.6"/></filter>
      </defs>
      <path d="M0 36 H24 C34 36 36 30 41 27 M79 27 C84 30 86 36 96 36 H120" fill="none" stroke="#d58fd7" strokeOpacity=".5" strokeWidth="6" filter="url(#cglow)"/>
      <path d="M0 35.6 H23 C33 35.6 36 30.8 42 27" fill="none" stroke="url(#tube)" strokeWidth="3.4" strokeLinecap="round"/>
      <path d="M78 27 C84 30.8 87 35.6 97 35.6 H120" fill="none" stroke="url(#tube)" strokeWidth="3.4" strokeLinecap="round"/>
      <path d="M0 34.4 H23 C32.5 34.4 35.4 29.8 41 26.2 M79 26.2 C84.6 29.8 87.5 34.4 97 34.4 H120" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth=".8"/>
      <path d="M53 29.4 C58 30.4 62 30.4 67 29.4" fill="none" stroke="#c28cc6" strokeOpacity=".6" strokeWidth="1.1"/>
      <ellipse cx="47" cy="30.4" rx="8" ry="1.8" fill="#12060f" opacity=".3"/><ellipse cx="73" cy="30.4" rx="8" ry="1.8" fill="#12060f" opacity=".3"/>
      {[47, 73].map(cx => (
        <g key={cx}>
          <circle cx={cx} cy="18" r="12" fill="url(#bead)"/>
          <circle cx={cx} cy="18" r="11.6" fill="none" stroke="#f3d9f3" strokeOpacity=".28" strokeWidth=".8"/>
          <ellipse cx={cx - 3.2} cy="13.4" rx="4.6" ry="2.7" fill="#fff" opacity=".3" transform={`rotate(-28 ${cx - 3.2} 13.4)`}/>
          <circle cx={cx + 3.4} cy="23.2" r="2.4" fill="#f3d9f3" opacity=".16"/>
        </g>
      ))}
    </svg>
  )
}
