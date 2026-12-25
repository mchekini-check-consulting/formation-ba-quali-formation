// SCRUM-280 : calculs d'affichage du tableau de bord (Prototype-tableau-de-bord), sans données

// 18 450 → « 18 450 » (espaces fines des nombres français)
export const nombre = (valeur) => valeur.toLocaleString('fr-FR')

// 9 800 → « 9,8 k€ »
export const kiloEuros = (valeur) => `${(valeur / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k€`

// Évolution d'une carte : « +21 % » (chiffre d'affaires, arrondi) ou « +4 pts » (taux) ; baisse avec le signe moins
export function evolution(valeur, precedente, mode) {
  const ecart = mode === 'pourcentage' ? Math.round(((valeur - precedente) / precedente) * 100) : valeur - precedente
  const signe = ecart < 0 ? '−' : '+'
  return { hausse: ecart >= 0, texte: `${signe}${Math.abs(ecart)} ${mode === 'pourcentage' ? '%' : 'pts'}` }
}

// SCRUM-300 : haut de l'axe à partir des mois [mois, réalisé, prévu] : le plus grand montant (prévu compris) plus 10 %,
// arrondi au demi-multiple de sa puissance de 10 supérieur (18 450 → 25 000, 3 300 → 4 000) ; 1 000 sans montant
export function maximumAxe(mois) {
  const plusGrand = Math.max(0, ...mois.map((m) => m[1] + m[2])) * 1.1
  if (!plusGrand) return 1000
  const pas = 10 ** Math.floor(Math.log10(plusGrand)) / 2
  return Math.ceil(plusGrand / pas) * pas
}

// Courbe lissée passant par les points (même tracé que le prototype)
export function courbeLissee(points) {
  let d = `M${points[0][0]},${points[0][1]}`
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i - 1] || points[i]
    const b = points[i]
    const c = points[i + 1]
    const e = points[i + 2] || c
    d += ` C${b[0] + (c[0] - a[0]) / 6},${b[1] + (c[1] - a[1]) / 6} ${c[0] - (e[0] - b[0]) / 6},${c[1] - (e[1] - b[1]) / 6} ${c[0]},${c[1]}`
  }
  return d
}

// Positions du graphique (dessin de 820 × 450) : un point par mois, et le montant prévu du dernier mois au-dessus
export function positions(graphique, largeur = 820, hauteur = 450) {
  const haut = 26
  const bas = hauteur - 34
  const zone = bas - haut
  const { mois, maximum } = graphique
  const xs = mois.map((_, i) => 30 + ((largeur - 70) * i) / (mois.length - 1))
  const points = mois.map((m, i) => [xs[i], bas - (m[1] / maximum) * zone])
  const dernier = mois[mois.length - 1]
  const prevu = dernier[2] ? { x: xs[xs.length - 1], y: bas - ((dernier[1] + dernier[2]) / maximum) * zone, valeur: dernier[1] + dernier[2] } : null
  return { bas, zone, points, prevu }
}
