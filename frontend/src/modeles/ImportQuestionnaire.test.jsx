import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { appliquerImport, FORMULAIRE_TROP_VOLUMINEUX, titreImporte, verifierFichierFormulaire } from './formulaires/reglesImport'

// SCRUM-242 « Importer son propre questionnaire ou quiz (Word ou Excel) » (RG69 à RG73) : POST /formulaires/import
// simulé avec les formulaires détectés par le backend dans les fichiers de test fournis
const q = (texte, type, options = [], autres = {}) => ({ texte, type, options, obligatoire: true, ...autres })
const note = (texte, type, options, bonnes, autres = {}) => q(texte, type, options, { points: 1, objectif: 1, bonnes_reponses: bonnes, ...autres })
const ACCUEIL = {
  titre: 'Questionnaire d\'accueil', nombre_questions: 6, nom_fichier: 'Questionnaire-accueil-test.docx',
  introduction: 'Merci de remplir ce questionnaire avant le début de la formation.',
  sections: [
    { titre: 'Votre situation', questions: [q('Décrivez votre poste et vos missions principales :', 'texte_long'),
      q('Depuis combien de temps occupez-vous ce poste ?', 'choix_unique', ['Moins d\'un an', 'De 1 à 5 ans', 'Plus de 5 ans']),
      q('Avez-vous déjà suivi une formation sur ce sujet ?', 'oui_non')] },
    { titre: 'Vos attentes', questions: [q('Quel est votre niveau actuel ?', 'echelle_1_5'),
      q('Quels points souhaitez-vous travailler ? (plusieurs réponses possibles)', 'choix_multiple', ['Les bases', 'Les cas pratiques', 'Les outils']),
      q('Avez-vous des attentes particulières pour cette formation ?', 'texte_long')] },
  ],
}
const QUIZ = {
  titre: 'Quiz final – Excel', nombre_questions: 5, nom_fichier: 'Quiz-final-test.docx', introduction: 'Cochez la ou les bonnes réponses.',
  sections: [
    { titre: 'Les bases', questions: [note('Quel raccourci copie une cellule ?', 'choix_unique_note', ['Ctrl + C', 'Ctrl + V', 'Ctrl + X'], [0]),
      note('Une formule commence toujours par le signe « = ».', 'vrai_faux_note', ['Vrai', 'Faux'], [0])] },
    { titre: 'Les fonctions', questions: [note('Quelles fonctions calculent un total ou une moyenne ?', 'choix_multiple_note', ['SOMME', 'MOYENNE', 'RECHERCHEV', 'SI'], [0, 1]),
      note('Quelle fonction cherche une valeur dans un tableau ?', 'choix_unique_note', ['SOMME', 'RECHERCHEV', 'NB.SI'], [], { a_verifier: true }),
      q('Expliquez à quoi sert un tableau croisé dynamique.', 'texte_long_corrige', [], { points: 1, objectif: 1 })] },
  ],
}
const EXCEL = {
  titre: 'Satisfaction - modèle Excel', nombre_questions: 4, nom_fichier: 'Questionnaire-modele-Excel-test.xlsx', introduction: '',
  sections: [
    { titre: 'Votre avis', questions: [q('Comment évaluez-vous l\'accueil ?', 'echelle_1_5'),
      q('Le rythme vous a-t-il convenu ?', 'choix_unique', ['Trop lent', 'Adapté', 'Trop rapide']), q('Recommanderiez-vous cette formation ?', 'oui_non')] },
    { titre: 'Vos suggestions', questions: [{ ...q('Avez-vous des suggestions d\'amélioration ?', 'texte_long'), obligatoire: false }] },
  ],
}
const DETECTES = { 'Questionnaire-accueil-test.docx': ACCUEIL, 'Quiz-final-test.docx': QUIZ, 'Questionnaire-modele-Excel-test.xlsx': EXCEL }
const SATISFACTION = { id: 'origine-SATISFACTION_CHAUD', code_origine: 'SATISFACTION_CHAUD', type: 'QUESTIONNAIRE',
  nom: 'Satisfaction à chaud', statut: 'ORIGINE', date_maj: null, nom_fichier_importe: null, variables: [], nombre_questions: 1,
  parametres: null, contenu: { introduction: 'Merci pour votre avis.', sections: [{ titre: 'Avis', questions: [q('Êtes-vous satisfait ?', 'echelle_1_5')] }] } }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ importer } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/formulaires/import')) {
      const fichier = options.body.get('fichier')
      return importer ? importer(fichier) : ok(DETECTES[fichier.name])
    }
    if (url.includes('/formulaires/modele-import')) return { ok: true, status: 200, blob: async () => new Blob(['PK']) }
    if (url.endsWith('/formulaires/?type=QUIZ')) return ok({ formulaires: [] })
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: [SATISFACTION] })
    if (url.endsWith('/formulaires/origine-SATISFACTION_CHAUD/')) {
      if (options.method !== 'PUT') return ok(SATISFACTION)
      const corps = JSON.parse(options.body)
      return ok({ ...SATISFACTION, id: 12, contenu: corps.contenu, statut: 'IMPORTE', nom_fichier_importe: corps.nom_fichier_importe,
        nombre_questions: 6, formations_avec_leur_copie: [] })
    }
    if (url.endsWith('/formulaires/') && options.method === 'POST') {
      const corps = JSON.parse(options.body)
      return ok({ ...corps, id: 30, statut: 'IMPORTE' }, 201)
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
let telecharges
beforeEach(() => {
  telecharges = []
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function clic() { telecharges.push(this.download) })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function afficher(chemin, options) {
  const fetchMock = simulerBackend(options)
  const router = createMemoryRouter(routes, { initialEntries: [chemin] })
  render(<RouterProvider router={router} />)
  return { fetchMock, router }
}
const fichier = (nom, taille = 1000) => {
  const f = new File(['x'], nom)
  Object.defineProperty(f, 'size', { value: taille })
  return f
}
const choisir = (libelle, f) => fireEvent.change(screen.getByLabelText(libelle), { target: { files: [f] } })
const imports = (fetchMock) => fetchMock.mock.calls.filter(([u]) => u.endsWith('/formulaires/import'))
const corps = (fetchMock, methode) => JSON.parse(fetchMock.mock.calls.find(([, o]) => o?.method === methode && typeof o.body === 'string')[1].body)
const titre = () => screen.getByRole('textbox', { name: 'Titre' })
const questionsAffichees = () => screen.getAllByRole('textbox', { name: /^Question \d+$/ }).map((c) => c.value)
const typeDe = (n) => screen.getByRole('combobox', { name: `Type de réponse de la question ${n}` }).value
const IMPORTER_QUESTIONNAIRE = 'Importer mon questionnaire (Word ou Excel)'

describe('Importer son propre questionnaire ou quiz (SCRUM-242)', () => {
  it('CA1 / CA2 : nouveau questionnaire + Word : titre du fichier, 2 parties, 6 questions et leurs types ; bandeau et panneau', async () => {
    const { fetchMock } = afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('article', { name: 'Nouveau questionnaire' })
    choisir(IMPORTER_QUESTIONNAIRE, fichier('Questionnaire-accueil-test.docx'))
    expect(await screen.findByText('« Questionnaire-accueil-test.docx » importé : 6 questions.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Vérifiez les questions encadrées en orange.')
    expect(titre().value).toBe('Questionnaire d\'accueil')
    expect(screen.getByRole('textbox', { name: 'Texte d’introduction' }).value).toBe(ACCUEIL.introduction)
    expect([1, 2].map((p) => screen.getByRole('textbox', { name: `Titre de la partie ${p}` }).value)).toEqual(['Votre situation', 'Vos attentes'])
    expect(questionsAffichees()).toHaveLength(6)
    expect([1, 2, 3, 4, 5, 6].map(typeDe)).toEqual(['texte_long', 'choix_unique', 'oui_non', 'echelle_1_5', 'choix_multiple', 'texte_long'])
    expect(screen.getAllByRole('textbox', { name: /^Réponse \d de la question 2$/ })).toHaveLength(3)
    expect(screen.getAllByRole('textbox', { name: /^Réponse \d de la question 5$/ })).toHaveLength(3)
    const envoi = imports(fetchMock)[0][1].body
    expect([envoi.get('type'), envoi.get('fichier').name]).toEqual(['QUESTIONNAIRE', 'Questionnaire-accueil-test.docx'])
    // Panneau : nom du fichier et « Remplacer le fichier » ; « J'ai compris » ferme le bandeau
    const panneau = screen.getByRole('complementary', { name: 'Outils de modification du questionnaire' })
    expect(within(panneau).getByText('Questionnaire importé')).toBeTruthy()
    expect(within(panneau).getByText('Questionnaire-accueil-test.docx')).toBeTruthy()
    expect(within(panneau).getByRole('button', { name: 'Remplacer le fichier' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'J’ai compris' }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('Modifications non enregistrées')).toBeTruthy()
  })

  it('« Enregistrer » un nouveau questionnaire importé : POST avec le nom du fichier (statut « Mon questionnaire »)', async () => {
    const { fetchMock, router } = afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('article', { name: 'Nouveau questionnaire' })
    choisir(IMPORTER_QUESTIONNAIRE, fichier('Questionnaire-accueil-test.docx'))
    await screen.findByRole('status')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
    const envoye = corps(fetchMock, 'POST')
    expect([envoye.nom, envoye.nom_fichier_importe, envoye.contenu.sections.length]).toEqual(['Questionnaire d\'accueil', 'Questionnaire-accueil-test.docx', 2])
  })

  it('CA3 : quiz Word : bonnes réponses ☒ reprises, question 4 sans bonne réponse encadrée en orange ; « C’est vérifié »', async () => {
    afficher('/bibliotheque/quiz/nouveau')
    await screen.findByRole('article', { name: 'Nouveau quiz' })
    choisir('Importer mon quiz (Word ou Excel)', fichier('Quiz-final-test.docx'))
    await screen.findByRole('status')
    expect(titre().value).toBe('Quiz final – Excel')
    const bonne = (texte) => screen.getAllByRole('button', { name: `Bonne réponse : ${texte}` })
    expect(bonne('Ctrl + C')[0].getAttribute('aria-pressed')).toBe('true')
    expect(bonne('Vrai')[0].getAttribute('aria-pressed')).toBe('true')
    expect(['SOMME', 'MOYENNE', 'RECHERCHEV'].map((t) => bonne(t)[0].getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false'])
    const encadrees = document.querySelectorAll('.pm-a-verifier')
    expect(encadrees).toHaveLength(1)
    expect(within(encadrees[0]).getByRole('textbox', { name: 'Question 4' })).toBeTruthy()
    expect(encadrees[0].textContent).toContain('Question importée : vérifiez le type et les réponses.')
    fireEvent.click(within(encadrees[0]).getByRole('button', { name: 'C’est vérifié' }))
    expect(document.querySelectorAll('.pm-a-verifier')).toHaveLength(0)
  })

  it('CA3 : indiquer la bonne réponse de la question à vérifier retire aussi l’encadré orange', async () => {
    afficher('/bibliotheque/quiz/nouveau')
    await screen.findByRole('article', { name: 'Nouveau quiz' })
    choisir('Importer mon quiz (Word ou Excel)', fichier('Quiz-final-test.docx'))
    await screen.findByRole('status')
    const encadree = document.querySelector('.pm-a-verifier')
    fireEvent.click(within(encadree).getByRole('button', { name: 'Bonne réponse : RECHERCHEV' }))
    expect(document.querySelectorAll('.pm-a-verifier')).toHaveLength(0)
  })

  it('CA4 : Excel dans un nouveau questionnaire : nom et 4 questions repris, la dernière facultative', async () => {
    afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('article', { name: 'Nouveau questionnaire' })
    choisir(IMPORTER_QUESTIONNAIRE, fichier('Questionnaire-modele-Excel-test.xlsx'))
    await screen.findByText('« Questionnaire-modele-Excel-test.xlsx » importé : 4 questions.')
    expect(titre().value).toBe('Satisfaction - modèle Excel')
    expect(questionsAffichees()).toHaveLength(4)
    expect(screen.getAllByRole('switch', { name: 'Obligatoire' }).map((s) => s.checked)).toEqual([true, true, true, false])
  })

  it('CA5 : PDF : « Format non accepté… », rien n’est envoyé ; plus de 10 Mo : message', async () => {
    const { fetchMock } = afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('article', { name: 'Nouveau questionnaire' })
    choisir(IMPORTER_QUESTIONNAIRE, fichier('Fichier-non-accepte-test.pdf'))
    expect((await screen.findByRole('alert')).textContent).toBe('Format non accepté. Importez un fichier Word (.docx) ou Excel (.xlsx).')
    choisir(IMPORTER_QUESTIONNAIRE, fichier('gros.xlsx', 11 * 1024 * 1024))
    expect(screen.getByRole('alert').textContent).toBe('Le fichier dépasse 10 Mo.')
    expect(imports(fetchMock)).toHaveLength(0)
  })

  it('CA6 : « Satisfaction à chaud » : questions remplacées, titre gardé ; après « Enregistrer », « Mon questionnaire »', async () => {
    const { fetchMock } = afficher('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    choisir(IMPORTER_QUESTIONNAIRE, fichier('Questionnaire-accueil-test.docx'))
    await screen.findByRole('status')
    expect(titre().value).toBe('Satisfaction à chaud')
    expect(questionsAffichees()).toEqual(ACCUEIL.sections.flatMap((s) => s.questions.map((x) => x.texte)))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Mon questionnaire')).toBeTruthy()
    const envoye = corps(fetchMock, 'PUT')
    expect([envoye.nom, envoye.nom_fichier_importe]).toEqual(['Satisfaction à chaud', 'Questionnaire-accueil-test.docx'])
    expect(screen.queryByText('Modifications non enregistrées')).toBeNull()
  })

  it('CA7 : import puis « ← Retour » › « Quitter sans enregistrer » : rien n’est créé ni modifié', async () => {
    const { fetchMock, router } = afficher('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    choisir(IMPORTER_QUESTIONNAIRE, fichier('Questionnaire-accueil-test.docx'))
    await screen.findByRole('status')
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
    expect(fetchMock.mock.calls.filter(([, o]) => ['PUT', 'POST'].includes(o?.method) && !o.body?.get)).toHaveLength(0)
  })

  it('RG72 : aucune question dans le fichier : message du serveur, rien ne change', async () => {
    const message = 'Aucune question n\'a été trouvée dans ce fichier. Vérifiez que chaque question finit par « ? » ou est numérotée, ou utilisez le modèle Excel.'
    afficher('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD', { importer: () => ok({ code: 'AUCUNE_QUESTION', detail: message }, 400) })
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    choisir(IMPORTER_QUESTIONNAIRE, fichier('vide.docx'))
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(questionsAffichees()).toEqual(['Êtes-vous satisfait ?'])
    expect(screen.queryByText('Modifications non enregistrées')).toBeNull()
  })

  it('glisser-déposer un fichier sur la zone d’import ; « Télécharger le modèle Excel »', async () => {
    const { fetchMock } = afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('article', { name: 'Nouveau questionnaire' })
    fireEvent.click(screen.getByRole('button', { name: 'Télécharger le modèle Excel' }))
    await waitFor(() => expect(telecharges).toEqual(['Modele-import-questionnaire.xlsx']))
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/formulaires/modele-import?type=QUESTIONNAIRE'))).toBe(true)
    const zone = screen.getByRole('button', { name: /Importer mon questionnaire/ })
    fireEvent.dragOver(zone)
    expect(zone.className).toContain('frm-depot-survol')
    fireEvent.dragLeave(zone)
    fireEvent.drop(zone, { dataTransfer: { files: [fichier('Questionnaire-modele-Excel-test.xlsx')] } })
    expect(await screen.findByText('« Questionnaire-modele-Excel-test.xlsx » importé : 4 questions.')).toBeTruthy()
  })
})

describe('Fenêtre « Importer un quiz » de la liste (SCRUM-242, RG69)', () => {
  async function ouvrirFenetre() {
    const rendu = afficher('/bibliotheque/quiz')
    fireEvent.click(await screen.findByRole('button', { name: /Importer mon quiz/ }))
    return { ...rendu, fenetre: screen.getByRole('dialog', { name: 'Importer un quiz' }) }
  }

  it('sans fichier : message ; nom vide : le quiz s’ouvre avec le titre du fichier, pas encore enregistré', async () => {
    const { fetchMock, router, fenetre } = await ouvrirFenetre()
    expect(within(fenetre).getByText('Word (.docx) ou Excel (.xlsx), 10 Mo maximum')).toBeTruthy()
    expect(within(fenetre).getByRole('textbox', { name: 'Nom du quiz (facultatif)' }).placeholder).toBe('Ex. : Quiz final Excel avancé')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Importer' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('Choisissez un fichier Word ou Excel.')
    choisir('Fichier du quiz', fichier('Quiz-final-test.docx'))
    expect(within(fenetre).getByText('Quiz-final-test.docx')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Importer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/quiz/nouveau'))
    await screen.findByRole('article', { name: 'Quiz final – Excel' })
    expect(screen.getByText('« Quiz-final-test.docx » importé : 5 questions.')).toBeTruthy()
    expect(screen.getByText('Quiz importé')).toBeTruthy()
    expect(fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST' && !o.body?.get)).toHaveLength(0)
  })

  it('nom saisi : il devient le titre ; « Annuler » ferme la fenêtre ; format refusé : message', async () => {
    const { fenetre } = await ouvrirFenetre()
    choisir('Fichier du quiz', fichier('quiz.pdf'))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Importer' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('Format non accepté. Importez un fichier Word (.docx) ou Excel (.xlsx).')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Importer mon quiz/ }))
    const autre = screen.getByRole('dialog')
    choisir('Fichier du quiz', fichier('Quiz-final-test.docx'))
    fireEvent.change(within(autre).getByRole('textbox', { name: 'Nom du quiz (facultatif)' }), { target: { value: 'Mon quiz Excel' } })
    fireEvent.click(within(autre).getByRole('button', { name: 'Importer' }))
    expect(await screen.findByRole('article', { name: 'Mon quiz Excel' })).toBeTruthy()
  })

  it('erreur du serveur : message dans la fenêtre', async () => {
    const rendu = afficher('/bibliotheque/quiz', { importer: () => ok({ code: 'FICHIER_ILLISIBLE', detail: 'Ce fichier n’a pas pu être lu.' }, 400) })
    fireEvent.click(await screen.findByRole('button', { name: /Importer mon quiz/ }))
    choisir('Fichier du quiz', fichier('abime.xlsx'))
    fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Ce fichier n’a pas pu être lu.')
    expect(rendu.router.state.location.pathname).toBe('/bibliotheque/quiz')
  })
})

describe('Règles de l’import (SCRUM-242)', () => {
  it('fichier accepté ; titre et introduction gardés quand le fichier n’en donne pas ; titre de la fenêtre', () => {
    expect(verifierFichierFormulaire(fichier('a.XLSX'))).toBeNull()
    expect(verifierFichierFormulaire(fichier('a.docx', 10 * 1024 * 1024 + 1))).toBe(FORMULAIRE_TROP_VOLUMINEUX)
    const contenu = { introduction: 'Intro', sections: [] }
    expect(appliquerImport({ contenu, nom: 'Mon titre' }, { titre: 'Fichier', introduction: '', sections: [{ titre: 'P', questions: [] }] }))
      .toEqual({ contenu: { introduction: 'Intro', sections: [{ titre: 'P', questions: [] }] }, nom: 'Mon titre' })
    expect(appliquerImport({ contenu, nom: 'Nouveau quiz' }, { titre: '', sections: [] }).nom).toBe('Nouveau quiz')
    expect(titreImporte('  ', { titre: '' }, 'mon-quiz.docx')).toBe('mon-quiz')
  })
})
