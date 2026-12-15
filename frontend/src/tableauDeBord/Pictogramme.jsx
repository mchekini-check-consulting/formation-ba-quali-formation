// Icônes du tableau de bord, reprises du prototype (traits de 24 × 24) : SCRUM-280, SCRUM-281, SCRUM-282
const ICONES = {
  euro: ['M17 6.5A7 7 0 1 0 17 17.5', 'M4 10h9M4 14h9'],
  personnes: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0', 'M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8'],
  stylo: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'],
  medaille: ['M18 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0', 'M15.5 13 17 22l-5-3-5 3 1.5-9'],
  enveloppe: ['M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z', 'm22 7-10 5L2 7'],
  document: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6M12 12v6M9 15h6'],
  calendrier: ['M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z', 'M16 2v4M8 2v4M3 10h18'],
  coche: ['M9 11l3 3L22 4', 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11'],
  valide: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', 'M8 12.5l2.7 2.7L16 9.8'],
  info: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', 'M12 16v-4M12 8h.01'],
  courbe: ['M7 17 17 7M7 7h10v10'],
  hausse: ['M7 17 17 7M8 7h9v9'],
  baisse: ['M7 7l10 10M17 7v10H7'],
  fleche: ['M5 12h14M13 6l6 6-6 6'],
  croix: ['M6 6l12 12M18 6 6 18'],
  etincelles: ['M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z', 'M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z'],
  horloge: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', 'M12 7v5l3 2'],
}

export function Pictogramme({ nom, taille = 17, epaisseur = 2 }) {
  return (
    <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={epaisseur}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {ICONES[nom].map((d) => <path key={d} d={d} />)}
    </svg>
  )
}
