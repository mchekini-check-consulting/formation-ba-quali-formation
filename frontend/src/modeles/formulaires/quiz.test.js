import { describe, expect, it } from 'vitest'
import {
  basculerBonneReponse, changerType, controler, controlerParametres, nouveauFormulaire, nouvelleQuestion,
  PARAMETRES_QUIZ_DEFAUT, supprimerReponse, totalPoints,
} from './questions'

// SCRUM-239 « Paramétrer un quiz » : règles des questions notées et des paramètres (RG51, RG55, RG56, RG57)
const notee = (type, options, bonnes = [], points = 1) => ({ ...nouvelleQuestion(type), texte: 'Q', options, bonnes_reponses: bonnes, points })
const avec = (...questions) => ({ introduction: '', sections: [{ titre: 'Partie 1', questions }] })
const position = { s: 0, q: 0 }
const quiz = (contenu, parametres = PARAMETRES_QUIZ_DEFAUT) => controler({ nom: 'Quiz Excel', type: 'QUIZ', contenu, parametres })

describe('Paramétrer un quiz (SCRUM-239)', () => {
  it('RG56 : une question notée a 1 point, l’objectif 1 et aucune bonne réponse ; vrai / faux : réponses fixes', () => {
    expect(nouvelleQuestion('choix_unique_note')).toEqual({ texte: '', type: 'choix_unique_note', obligatoire: true,
      options: ['Réponse 1', 'Réponse 2'], bonnes_reponses: [], points: 1, objectif: 1 })
    expect(nouvelleQuestion('vrai_faux_note').options).toEqual(['Vrai', 'Faux'])
    expect(nouvelleQuestion('texte_long_corrige')).toMatchObject({ points: 1, objectif: 1, options: [] })
    expect(nouvelleQuestion('signature')).not.toHaveProperty('points')
    expect(nouveauFormulaire('QUIZ').parametres).toEqual({ seuil: 70, acquis: 70, en_cours: 50, tentatives: 1, melange: true, correction: true })
    expect(nouveauFormulaire('QUESTIONNAIRE').parametres).toBeNull()
  })

  it('CA1 : choix unique : un clic sur une autre réponse la rend seule bonne ; vrai / faux de même', () => {
    let contenu = avec(notee('choix_unique_note', ['A', 'B', 'C'], [0]))
    contenu = basculerBonneReponse(contenu, position, 2)
    expect(contenu.sections[0].questions[0].bonnes_reponses).toEqual([2])
    const vf = basculerBonneReponse(avec(notee('vrai_faux_note', ['Vrai', 'Faux'], [0])), position, 1)
    expect(vf.sections[0].questions[0].bonnes_reponses).toEqual([1])
  })

  it('choix multiples : plusieurs bonnes réponses, un second clic retire la réponse', () => {
    let contenu = avec(notee('choix_multiple_note', ['A', 'B', 'C']))
    contenu = basculerBonneReponse(basculerBonneReponse(contenu, position, 2), position, 0)
    expect(contenu.sections[0].questions[0].bonnes_reponses).toEqual([0, 2])
    expect(basculerBonneReponse(contenu, position, 2).sections[0].questions[0].bonnes_reponses).toEqual([0])
  })

  it('les bonnes réponses suivent leur réponse quand une réponse est supprimée', () => {
    const contenu = supprimerReponse(avec(notee('choix_multiple_note', ['A', 'B', 'C'], [0, 2])), position, 0)
    expect(contenu.sections[0].questions[0].bonnes_reponses).toEqual([1])
  })

  it('changer de type : vrai / faux prend ses réponses fixes ; choix unique ne garde qu’une bonne réponse', () => {
    const multiple = avec(notee('choix_multiple_note', ['A', 'B', 'C'], [0, 2]))
    expect(changerType(multiple, position, 'choix_unique_note').sections[0].questions[0].bonnes_reponses).toEqual([0])
    const vf = changerType(multiple, position, 'vrai_faux_note').sections[0].questions[0]
    expect([vf.options, vf.bonnes_reponses]).toEqual([['Vrai', 'Faux'], [0]])
    const libre = changerType(avec({ texte: 'Q', type: 'signature', options: [], obligatoire: true }), position, 'texte_long_corrige')
    expect(libre.sections[0].questions[0]).toMatchObject({ points: 1, objectif: 1 })
    expect(changerType(multiple, position, 'signature').sections[0].questions[0]).not.toHaveProperty('bonnes_reponses')
  })

  it('CA3 : total des points des questions notées', () => {
    expect(totalPoints(avec(notee('choix_unique_note', ['A', 'B'], [0], 2), notee('ordre_note', ['1', '2'], [], 3),
      { texte: 'Signature', type: 'signature', options: [], obligatoire: true }))).toBe(5)
  })

  it('CA2 : question notée sans bonne réponse : « Indiquez la bonne réponse de la question n. »', () => {
    const contenu = avec(notee('choix_unique_note', ['A', 'B'], [0]), notee('choix_multiple_note', ['A', 'B'], []))
    expect(quiz(contenu)).toBe('Indiquez la bonne réponse de la question 2.')
    expect(quiz(avec(notee('ordre_note', ['1', '2'])))).toBeNull() // l'ordre saisi est le bon ordre
  })

  it('CA5 / RG57 : paramètres refusés avec le message exact ; acceptés sinon', () => {
    const avecParametres = (valeurs) => controlerParametres({ ...PARAMETRES_QUIZ_DEFAUT, ...valeurs })
    expect(avecParametres({ acquis: 70, en_cours: 80 })).toBe('Le palier « En cours d\'acquisition » doit être inférieur au palier « Acquis ».')
    expect(avecParametres({ seuil: 101 })).toBe('Le seuil de réussite doit être compris entre 0 et 100 %.')
    expect(avecParametres({ seuil: '' })).toBe('Le seuil de réussite doit être compris entre 0 et 100 %.')
    expect(avecParametres({ acquis: 0, en_cours: 0 })).toBe('Le palier « Acquis » doit être compris entre 1 et 100 %.')
    expect(avecParametres({ tentatives: 0 })).toBe('Le nombre de tentatives doit être d\'au moins 1.')
    expect(avecParametres({ seuil: 80, tentatives: 3 })).toBeNull()
    expect(quiz(avec(notee('choix_unique_note', ['A', 'B'], [0])), { ...PARAMETRES_QUIZ_DEFAUT, seuil: 120 }))
      .toBe('Le seuil de réussite doit être compris entre 0 et 100 %.')
  })
})
