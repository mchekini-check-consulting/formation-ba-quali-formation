import { describe, expect, it } from 'vitest'
import * as exemples from './donneesExemple'
import { CARTES, GRAPHIQUES, PERIODE_PAR_DEFAUT, PERIODES, QUALIOPI } from './donneesExemple'
import { courbeLissee, evolution, kiloEuros, nombre, positions } from './graphique'

// SCRUM-280 : calculs d'affichage et données d'exemple du tableau de bord

describe('Calculs d’affichage', () => {
  it('nombres à la française et montants en k€', () => {
    expect(nombre(18450).replace(/\s/g, ' ')).toBe('18 450')
    expect(kiloEuros(9800)).toBe('9,8 k€')
    expect(kiloEuros(31050)).toBe('31,1 k€')
    expect(kiloEuros(20000)).toBe('20 k€')
  })

  it('évolution : en % arrondi pour le chiffre d’affaires, en points pour les taux, signe moins en cas de baisse', () => {
    expect(evolution(18450, 15200, 'pourcentage')).toEqual({ hausse: true, texte: '+21 %' })
    expect(evolution(76, 72, 'points')).toEqual({ hausse: true, texte: '+4 pts' })
    expect(evolution(15200, 16800, 'pourcentage')).toEqual({ hausse: false, texte: '−10 %' })
    expect(evolution(70, 70, 'points')).toEqual({ hausse: true, texte: '+0 pts' })
  })

  it('courbe lissée : part du premier point et finit sur le dernier', () => {
    const d = courbeLissee([[0, 10], [10, 0], [20, 10]])
    expect(d.startsWith('M0,10 C')).toBe(true)
    expect(d.endsWith(' 20,10')).toBe(true)
    expect(d.match(/C/g)).toHaveLength(2)
  })

  it('positions : un point par mois sur la largeur, le prévu du dernier mois au-dessus', () => {
    const { bas, points, prevu } = positions(GRAPHIQUES.ca, 820, 450)
    expect(bas).toBe(416)
    expect(points).toHaveLength(6)
    expect(points[0][0]).toBe(30)
    expect(points[5][0]).toBe(780)
    expect(prevu.x).toBe(780)
    expect(prevu.valeur).toBe(31050)
    expect(prevu.y).toBeLessThan(points[5][1])
    expect(positions({ mois: [['A', 1, 0], ['B', 2, 0]], maximum: 4 }).prevu).toBeNull()
  })
})

describe('Données d’exemple (un seul fichier, remplacé par SCRUM-281 et SCRUM-282)', () => {
  it('4 périodes, « Ce mois-ci » par défaut ; seul le chiffre d’affaires reste en exemple (SCRUM-281 : taux du serveur)', () => {
    expect(PERIODES.map((p) => p.libelle)).toEqual(['Ce mois-ci', 'Mois dernier', '3 derniers mois', 'Cette année'])
    expect(PERIODES.map((p) => p.code)).toEqual(['mois', 'dernier', 'trois', 'annee']) // codes de l'API
    expect(PERIODES.find((p) => p.code === PERIODE_PAR_DEFAUT).libelle).toBe('Ce mois-ci')
    for (const p of PERIODES) expect(Object.keys(p)).toEqual(['code', 'libelle', 'chiffreAffaires'])
    expect(CARTES.map((c) => c.cle)).toEqual(['chiffreAffaires', 'remplissage', 'presence'])
  })

  it('graphiques sur 6 mois ; Qualiopi cohérent ; plus d’actions d’exemple (SCRUM-282)', () => {
    for (const g of Object.values(GRAPHIQUES)) expect(g.mois).toHaveLength(6)
    expect(QUALIOPI.total - QUALIOPI.valides).toBe(QUALIOPI.aCompleter)
    expect(Math.round((QUALIOPI.valides / QUALIOPI.total) * 100)).toBe(QUALIOPI.pourcentage)
    expect(exemples.ACTIONS).toBeUndefined() // SCRUM-282 : les actions viennent du serveur
  })
})
