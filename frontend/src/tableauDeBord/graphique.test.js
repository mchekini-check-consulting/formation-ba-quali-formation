import { describe, expect, it } from 'vitest'
import * as exemples from './donneesExemple'
import { CARTES, GRAPHIQUES, PERIODE_PAR_DEFAUT, PERIODES } from './donneesExemple'
import { courbeLissee, evolution, kiloEuros, maximumAxe, nombre, positions } from './graphique'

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
    const mois = [['Juil.', 9800, 0], ['Août', 7200, 0], ['Sept.', 14600, 0], ['Oct.', 19900, 0], ['Nov.', 15200, 0], ['Déc.', 18450, 12600]]
    const { bas, points, prevu } = positions({ mois, maximum: 35000 }, 820, 450)
    expect(bas).toBe(416)
    expect(points).toHaveLength(6)
    expect(points[0][0]).toBe(30)
    expect(points[5][0]).toBe(780)
    expect(prevu.x).toBe(780)
    expect(prevu.valeur).toBe(31050)
    expect(prevu.y).toBeLessThan(points[5][1])
    expect(positions({ mois: [['A', 1, 0], ['B', 2, 0]], maximum: 4 }).prevu).toBeNull()
  })

  it('SCRUM-300 : haut de l’axe calculé à partir des montants (prévu compris), arrondi', () => {
    expect(maximumAxe([['Nov.', 15200, 0], ['Déc.', 18450, 12600]])).toBe(35000)
    expect(maximumAxe([['Nov.', 3300, 0], ['Déc.', 0, 0]])).toBe(4000)
    expect(maximumAxe([['Nov.', 0, 0], ['Déc.', 0, 0]])).toBe(1000)
  })
})

describe('Données d’exemple (un seul fichier, remplacé par SCRUM-281 et SCRUM-282)', () => {
  it('4 périodes, « Ce mois-ci » par défaut ; plus de chiffre d’affaires d’exemple (SCRUM-300 : calculé à partir des factures)', () => {
    expect(PERIODES.map((p) => p.libelle)).toEqual(['Ce mois-ci', 'Mois dernier', '3 derniers mois', 'Cette année'])
    expect(PERIODES.map((p) => p.code)).toEqual(['mois', 'dernier', 'trois', 'annee']) // codes de l'API
    expect(PERIODES.find((p) => p.code === PERIODE_PAR_DEFAUT).libelle).toBe('Ce mois-ci')
    for (const p of PERIODES) expect(Object.keys(p)).toEqual(['code', 'libelle'])
    expect(CARTES.map((c) => c.cle)).toEqual(['chiffreAffaires', 'remplissage', 'presence'])
    expect(CARTES[0].titre).toBe('Chiffre d’affaires HT')
  })

  it('graphiques sur 6 mois ; plus d’actions ni de Qualiopi d’exemple (SCRUM-282, SCRUM-283)', () => {
    expect(GRAPHIQUES.sessions.mois).toHaveLength(6)
    expect(GRAPHIQUES.ca.mois).toBeUndefined() // SCRUM-300 : les mois du chiffre d'affaires viennent du serveur
    expect(GRAPHIQUES.ca.maximum).toBeUndefined()
    expect(exemples.QUALIOPI).toBeUndefined() // SCRUM-283 : la conformité vient du serveur
    expect(exemples.ACTIONS).toBeUndefined() // SCRUM-282 : les actions viennent du serveur
  })
})
