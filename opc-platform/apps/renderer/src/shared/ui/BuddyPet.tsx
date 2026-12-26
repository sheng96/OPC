import { useId } from 'react';
import type { BuddyClipKey } from '@opc/shared/buddyActions';

export function BuddyPet({ kind, clip }: { kind: 'cat' | 'rabbit'; clip: BuddyClipKey }) {
  const id = useId();
  const cat = kind === 'cat';
  const happy = clip === 'completed';
  const asleep = clip === 'sleeping';
  const busy = [
    'working',
    'coding',
    'searching',
    'reading_docs',
    'image_gen',
    'video_gen',
  ].includes(clip);
  const fur = 'url(#' + id + ')';
  const rim = cat ? '#d87329' : '#ac95d2';
  const cream = cat ? '#fff3d9' : '#fffaff';
  const ink = '#402b35';
  const sides = [-1, 1];
  return (
    <svg viewBox="0 0 160 160" className="size-full overflow-visible" fill={fur}>
      <defs>
        <radialGradient id={id} cx="45%" cy="30%" r="72%">
          <stop stopColor={cat ? '#ffdb90' : '#fffaff'} />
          <stop offset="0.72" stopColor={cat ? '#ffaf54' : '#e9d9ff'} />
          <stop offset="1" stopColor={rim} />
        </radialGradient>
      </defs>
      {cat && (
        <path
          d="M105 130Q141 137 139 104"
          fill="none"
          stroke="#f59e44"
          strokeWidth="15"
          strokeLinecap="round"
        />
      )}
      <ellipse cx="80" cy="119" rx="36" ry="30" />
      <ellipse cx="80" cy="124" rx="23" ry="22" fill={cream} />
      {sides.map((side) => (
        <g key={side} transform={'translate(80 0) scale(' + side + ' 1)'}>
          <ellipse cx="24" cy="141" rx="15" ry="10" fill={fur} />
          <ellipse cx="24" cy="141" rx="8" ry="5" fill="#ffb5a3" />
          <ellipse cx="27" cy="117" rx="10" ry="15" transform="rotate(35 27 117)" />
        </g>
      ))}
      <path d="M48 98Q80 108 112 98L111 111Q80 122 49 111Z" fill={cat ? '#22968b' : '#d96c91'} />
      <circle cx="80" cy="116" r="7" fill="#ffc052" stroke="#fff1ae" strokeWidth="2" />
      <g className="buddy-pet-head">
        {sides.map((side) => (
          <g key={side} transform={'translate(80 0) scale(' + side + ' 1)'}>
            {cat ? (
              <>
                <path d="M15 38Q49 -2 53 17L56 67Z" stroke={rim} strokeWidth="2" />
                <path d="M27 39Q48 12 48 24L51 53Z" fill="#ee9273" />
              </>
            ) : (
              <>
                <path
                  d="M22 40C55 -6 83 51 72 87C65 108 41 93 44 67Z"
                  stroke={rim}
                  strokeWidth="1.5"
                />
                <ellipse cx="59" cy="67" rx="9" ry="20" fill="#fac4d9" />
              </>
            )}
          </g>
        ))}
        <path
          d="M80 21C117 21 134 43 135 73C136 100 108 109 80 109S24 100 25 73C26 43 43 21 80 21Z"
          stroke={rim}
          strokeWidth="1.4"
        />
        {cat && <path d="M57 26Q70 46 67 23M74 22Q80 56 86 22M93 23Q90 46 103 26" fill="#ea8838" />}
        <path
          d="M80 70C93 70 91 83 125 84Q120 105 80 106Q40 105 35 84C69 83 67 70 80 70"
          fill={cream}
        />
        {sides.map((side) => (
          <g key={side} transform={'translate(80 0) scale(' + side + ' 1)'}>
            <ellipse cx="37" cy="79" rx="9" ry="5" fill="#fb948a" opacity=".7" />
            {happy || asleep || clip === 'error' ? (
              <path
                d={happy ? 'M14 69q8 -13 16 0' : 'M14 65q8 9 16 0'}
                stroke={ink}
                strokeWidth="4"
                fill="none"
                strokeLinecap="round"
              />
            ) : (
              <g className="buddy-pet-eye">
                <ellipse cx="22" cy="65" rx="7" ry="9" fill={ink} />
                <circle cx="20" cy="62" r="2.6" fill="white" />
              </g>
            )}
            {cat && (
              <path
                d="M45 76l14 -4M45 82l14 2"
                stroke="#975637"
                strokeWidth="2"
                strokeLinecap="round"
              />
            )}
          </g>
        ))}
        <path d="M75 75Q80 72 85 75Q80 84 75 75" fill={ink} />
        {happy || clip === 'speaking' ? (
          <path d="M73 82H87Q86 99 73 82" fill="#d96076" />
        ) : (
          <path
            d="M71 83Q76 87 80 81Q84 87 89 83"
            stroke={ink}
            strokeWidth="2.5"
            strokeLinecap="round"
            fill="none"
          />
        )}
      </g>
      {busy && (
        <g>
          <path
            d="M43 110Q42 105 48 105H112Q118 105 117 110L112 141H48Z"
            fill="#737e9f"
            stroke="#c0c9e0"
            strokeWidth="2"
          />
          <rect x="39" y="140" width="82" height="5" rx="2.5" fill="#545e7c" />
          <path d="M80 114L83 121L90 124L83 127L80 134L77 127L70 124L77 121Z" fill="white" />
        </g>
      )}
      {happy && (
        <path d="M128 9L132 21L144 25L132 29L128 41L124 29L112 25L124 21Z" fill="#ffbf42" />
      )}
      {['thinking', 'waiting_user', 'error', 'sleeping', 'listening'].includes(clip) && (
        <text
          x="130"
          y="34"
          fontSize="28"
          fontWeight="bold"
          fill={clip === 'error' ? '#f56a60' : '#8f80d4'}
        >
          {asleep ? 'z' : clip === 'error' ? '!' : clip === 'listening' ? '♪' : '?'}
        </text>
      )}
    </svg>
  );
}
