import { describe, expect, it } from 'vitest'
import {
  ajouterPartie, ajouterQuestion, ajouterReponse, changerType, controler, deplacerPartie, deplacerQuestion,
  dupliquerQuestion, erreurQuestion, insererVariable, modifier, nombreQuestions, nouvelleQuestion, numeroQuestion,
  supprimerPartie, supprimerQuestion, supprimerReponse,
} from './questions'

// SCRUM-237 : règles de modification d'un formulaire (RG46, RG48, RG49, RG51, RG52)
const q = (texte, type = 'oui_non', options = []) => ({ texte, type, options, obligatoire: true })
const CONTENU = { introduction: 'Bonjour', sections: [
  { titre: 'A', questions: [q('A1'), q('A2')] },
  { titre: 'B', questions: [q('B1')] },
] }
const textes = (contenu) => contenu.sections.map((s) => s.questions.map((x) => x.texte))

describe('Modifier un formulaire (SCRUM-237)', () => {
  it('les fonctions ne modifient jamais le contenu reçu', () => {
    const avant = structuredClone(CONTENU)
    modifier(CONTENU, ['sections', 0, 'questions', 0, 'texte'], 'X')
    deplacerQuestion(CONTENU, { s: 0, q: 1 }, 1)
    supprimerPartie(CONTENU, 0)
    expect(CONTENU).toEqual(avant)
  })

  it('modifier un texte par son chemin', () => {
    expect(modifier(CONTENU, ['introduction'], 'Merci').introduction).toBe('Merci')
    expect(modifier(CONTENU, ['sections', 1, 'titre'], 'Partie B').sections[1].titre).toBe('Partie B')
  })

  it('RG48 : monter et descendre une question dans sa partie', () => {
    const { contenu, position } = deplacerQuestion(CONTENU, { s: 0, q: 0 }, 1)
    expect(textes(contenu)).toEqual([['A2', 'A1'], ['B1']])
    expect(position).toEqual({ s: 0, q: 1 })
  })

  it('RG48 : descendre la dernière question d’une partie la met en tête de la partie suivante', () => {
    const { contenu, position } = deplacerQuestion(CONTENU, { s: 0, q: 1 }, 1)
    expect(textes(contenu)).toEqual([['A1'], ['A2', 'B1']])
    expect(position).toEqual({ s: 1, q: 0 })
  })

  it('RG48 : monter la première question d’une partie la met à la fin de la partie précédente ; rien aux extrémités', () => {
    const { contenu, position } = deplacerQuestion(CONTENU, { s: 1, q: 0 }, -1)
    expect(textes(contenu)).toEqual([['A1', 'A2', 'B1'], []])
    expect(position).toEqual({ s: 0, q: 2 })
    expect(deplacerQuestion(CONTENU, { s: 0, q: 0 }, -1).contenu).toBe(CONTENU)
    expect(deplacerQuestion(CONTENU, { s: 1, q: 0 }, 1).contenu).toBe(CONTENU)
  })

  it('RG46 : ajouter une question après la position du curseur, sinon à la fin', () => {
    const apres = ajouterQuestion(CONTENU, { s: 0, q: 0 }, 'oui_non')
    expect(textes(apres.contenu)).toEqual([['A1', '', 'A2'], ['B1']])
    expect(apres.position).toEqual({ s: 0, q: 1 })
    expect(numeroQuestion(apres.contenu, apres.position)).toBe(2)
    const fin = ajouterQuestion(CONTENU, null, 'choix_unique')
    expect(fin.position).toEqual({ s: 1, q: 1 })
    expect(fin.contenu.sections[1].questions[1]).toEqual(nouvelleQuestion('choix_unique'))
    expect(nouvelleQuestion('choix_unique').options).toEqual(['Réponse 1', 'Réponse 2'])
    expect(nouvelleQuestion('oui_non').options).toEqual([])
  })

  it('dupliquer et supprimer une question', () => {
    expect(textes(dupliquerQuestion(CONTENU, { s: 0, q: 0 }))).toEqual([['A1', 'A1', 'A2'], ['B1']])
    expect(textes(supprimerQuestion(CONTENU, { s: 0, q: 0 }))).toEqual([['A2'], ['B1']])
  })

  it('RG48 : changer le type ; une question à choix reçoit 2 réponses à compléter si elle n’en a pas', () => {
    const choix = changerType(CONTENU, { s: 0, q: 0 }, 'choix_unique').sections[0].questions[0]
    expect(choix).toEqual({ ...q('A1', 'choix_unique'), options: ['Réponse 1', 'Réponse 2'] })
    const garde = changerType({ ...CONTENU, sections: [{ titre: 'A', questions: [q('C', 'choix_multiple', ['x', 'y', 'z'])] }] },
      { s: 0, q: 0 }, 'choix_unique')
    expect(garde.sections[0].questions[0].options).toEqual(['x', 'y', 'z'])
    // Une échelle des fichiers fournis a une « réponse » descriptive : remplacée par 2 réponses à compléter
    const echelle = { introduction: '', sections: [{ titre: 'A', questions: [q('Délai', 'echelle_1_5', ['Échelle 1 à 5 (1 = …)'])] }] }
    expect(changerType(echelle, { s: 0, q: 0 }, 'choix_unique').sections[0].questions[0].options).toEqual(['Réponse 1', 'Réponse 2'])
  })

  it('ajouter et supprimer une réponse', () => {
    const avecChoix = changerType(CONTENU, { s: 0, q: 0 }, 'choix_unique')
    expect(ajouterReponse(avecChoix, { s: 0, q: 0 }).sections[0].questions[0].options).toEqual(['Réponse 1', 'Réponse 2', ''])
    expect(supprimerReponse(avecChoix, { s: 0, q: 0 }, 0).sections[0].questions[0].options).toEqual(['Réponse 2'])
  })

  it('RG48 : parties : ajouter, déplacer, supprimer (ses questions vont à la voisine ; au moins une partie)', () => {
    const ajoutee = ajouterPartie(CONTENU)
    expect(ajoutee.sections.map((s) => s.titre)).toEqual(['A', 'B', 'Nouvelle partie'])
    expect(ajoutee.sections[2].questions).toHaveLength(1)
    expect(deplacerPartie(CONTENU, 1, -1).sections.map((s) => s.titre)).toEqual(['B', 'A'])
    expect(deplacerPartie(CONTENU, 0, -1)).toBe(CONTENU)
    expect(textes(supprimerPartie(CONTENU, 1))).toEqual([['A1', 'A2', 'B1']])
    expect(textes(supprimerPartie(CONTENU, 0))).toEqual([['A1', 'A2', 'B1']])
    const seule = { introduction: '', sections: [{ titre: 'A', questions: [] }] }
    expect(supprimerPartie(seule, 0)).toBe(seule)
    expect(nombreQuestions(CONTENU)).toBe(3)
  })

  it('RG46 bis : raison de l’encadré rouge', () => {
    expect(erreurQuestion(q('  '))).toBe('Texte de la question à saisir')
    expect(erreurQuestion(q('Choix', 'choix_unique', ['a', ' ']))).toBe('Au moins 2 réponses à proposer')
    expect(erreurQuestion(q('Choix', 'choix_unique', ['a', 'b']))).toBeNull()
    // SCRUM-239 (RG56) : une question notée à cocher doit avoir sa bonne réponse
    expect(erreurQuestion(q('Vrai ?', 'vrai_faux_note', ['Vrai', 'Faux']))).toBe('Bonne réponse à indiquer')
    expect(erreurQuestion({ ...q('Vrai ?', 'vrai_faux_note', ['Vrai', 'Faux']), bonnes_reponses: [0] })).toBeNull()
  })

  it('RG51 : contrôles à l’enregistrement, dans l’ordre, avec le numéro de la question', () => {
    const avec = (questions) => ({ introduction: '', sections: [{ titre: 'A', questions }] })
    expect(controler({ nom: 'Satisfaction', type: 'QUESTIONNAIRE', contenu: CONTENU })).toBeNull()
    expect(controler({ nom: ' ', type: 'QUESTIONNAIRE', contenu: CONTENU })).toBe('Donnez un titre à votre questionnaire avant d\'enregistrer.')
    expect(controler({ nom: 'Nouveau quiz', type: 'QUIZ', contenu: CONTENU })).toBe('Donnez un titre à votre quiz avant d\'enregistrer.')
    expect(controler({ nom: 'Q', type: 'QUESTIONNAIRE', contenu: avec([q('1'), q('2'), q('')]) })).toBe('La question 3 n\'a pas de texte.')
    expect(controler({ nom: 'Q', type: 'QUESTIONNAIRE', contenu: avec([q('1', 'choix_multiple', ['a'])]) }))
      .toBe('La question 1 doit proposer au moins 2 réponses.')
    expect(controler({ nom: 'Q', type: 'QUESTIONNAIRE', contenu: avec([]) })).toBe('Ajoutez au moins une question.')
  })

  it('RG52 : insérer une variable à la place de la sélection', () => {
    expect(insererVariable('Bonjour !', 8, 8, 'apprenant_prenom')).toEqual({ valeur: 'Bonjour {{apprenant_prenom}}!', curseur: 28 })
    expect(insererVariable('Bonjour X', 8, 9, 'apprenant_prenom').valeur).toBe('Bonjour {{apprenant_prenom}}')
  })
})
