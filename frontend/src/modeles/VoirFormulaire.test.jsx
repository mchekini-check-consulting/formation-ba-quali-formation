import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { PageFormulaire } from './formulaires/PageFormulaire'

// SCRUM-236 « Voir un questionnaire ou un quiz » (RG45, RG50) : GET /formulaires/, /formulaires/<id>/,
// /formulaires/<id>/origine et /variables/ simulés
const CONTENU = {
  introduction: 'Merci d\'avoir suivi la formation « {{formation_intitule}} ».',
  sections: [
    { titre: '1. Avant la formation', questions: [
      { texte: 'Les informations reçues étaient claires', type: 'echelle_1_5', options: [], obligatoire: true },
      { texte: 'Le délai vous a convenu', type: 'echelle_1_5', options: [], obligatoire: true },
    ] },
    { titre: '2. Les objectifs', questions: [{ texte: 'Les objectifs étaient clairs', type: 'oui_non', options: [], obligatoire: false }] },
  ],
}
const ORIGINE_CONTENU = { introduction: 'Version fournie', sections: [{ titre: 'Fournie', questions: [] }] }
const VARIABLES = [{ code: 'formation_intitule', libelle: 'Intitulé de la formation' }]
const CATALOGUE = [{ code: 'formation_intitule', libelle: 'Intitulé de la formation', categorie: 'Formation', exemple: 'Management d’équipe' }]
const SATISFACTION = { id: 'origine-SATISFACTION_CHAUD', code_origine: 'SATISFACTION_CHAUD', type: 'QUESTIONNAIRE',
  nom: 'Satisfaction à chaud', statut: 'ORIGINE', contenu: CONTENU, date_maj: null, nom_fichier_importe: null,
  variables: VARIABLES, nombre_questions: 3, parametres: null }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend(formulaire = SATISFACTION) {
  const fetchMock = vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok(CATALOGUE)
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: [formulaire] })
    if (url.includes('/formulaires/inconnu/')) return ok({ code: 'FORMULAIRE_INTROUVABLE', detail: 'Questionnaire introuvable' }, 404)
    if (url.endsWith('/origine')) return ok({ ...SATISFACTION, contenu: ORIGINE_CONTENU, nombre_questions: 0 })
    if (url.endsWith(`/formulaires/${encodeURIComponent(formulaire.id)}/`)) return ok(formulaire)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse) {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
async function ouvrir(formulaire = SATISFACTION) {
  simulerBackend(formulaire)
  const router = afficher(`/bibliotheque/questionnaires/${encodeURIComponent(formulaire.id)}`)
  const page = await screen.findByRole('article', { name: formulaire.nom })
  return { router, page }
}
const voirOrigine = () => fireEvent.click(screen.getByRole('button', { name: 'Voir le modèle d’origine' }))

describe('Page d’un questionnaire (SCRUM-236)', () => {
  it('CA1 : un clic sur la carte « Satisfaction à chaud » ouvre sa page avec toutes ses questions', async () => {
    simulerBackend()
    const router = afficher('/bibliotheque/questionnaires')
    const carte = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(within(carte).getByRole('link', { name: 'Satisfaction à chaud' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD'))
    const page = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    // SCRUM-237 : la page s'ouvre directement modifiable (RG45), avec ses textes dans des champs
    expect(within(page).getByRole('textbox', { name: 'Titre' }).value).toBe('Satisfaction à chaud')
    expect([...page.querySelectorAll('.pm-numero')].map((b) => b.textContent)).toEqual(['1.', '2.', '3.'])
    expect(page.querySelectorAll('.pf-obligatoire')).toHaveLength(2)
    expect(within(page).getByRole('textbox', { name: 'Texte d’introduction' }).value).toContain('{{formation_intitule}}')
  })

  it('RG45 : en-tête : nom, statut « Modèle d’origine », nombre de questions, « Voir le modèle d’origine », « + Créer un questionnaire » (SCRUM-238), « Enregistrer »', async () => {
    await ouvrir()
    expect(screen.getByRole('heading', { level: 1, name: 'Satisfaction à chaud' })).toBeTruthy()
    expect(document.querySelector('.frm-meta').textContent).toBe('Modèle d’origine3 questions')
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Questionnaires › Satisfaction à chaud')
    expect(screen.getByRole('button', { name: 'Voir le modèle d’origine' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Enregistrer' }).disabled).toBe(false) // actif depuis SCRUM-237
    expect(screen.getAllByRole('button').filter((b) => b.closest('.mod-actions')).map((b) => b.textContent))
      .toEqual(['Voir le modèle d’origine', ' Créer un questionnaire', 'Enregistrer'])
    expect(document.querySelector('.mod-entete p:not(.frm-meta)')).toBeNull() // RG50 : pas de phrase d'aide
  })

  it('« ← Retour » revient à la liste des questionnaires', async () => {
    const { router } = await ouvrir()
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
  })

  it('CA2 : « Aperçu avec des données d’exemple » : {{formation_intitule}} remplacé par l’exemple, rien n’est modifiable', async () => {
    await ouvrir()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aperçu avec des données d’exemple' }))
    const apercu = screen.getByRole('article', { name: 'Satisfaction à chaud (aperçu)' })
    expect(apercu.querySelector('.pf-intro').textContent).toBe('Merci d\'avoir suivi la formation « Management d’équipe ».')
    expect(apercu.textContent).not.toContain('[Intitulé de la formation]')
    expect(apercu.querySelectorAll('input, textarea, select, [contenteditable="true"]')).toHaveLength(0)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aperçu avec des données d’exemple' }))
    expect(screen.getByRole('textbox', { name: 'Texte d’introduction' }).value).toContain('{{formation_intitule}}')
  })

  it('CA3 : questionnaire « Personnalisé » : la version fournie dans une fenêtre avec « Rétablir le modèle d’origine » et « Fermer »', async () => {
    const personnalise = { ...SATISFACTION, id: 12, statut: 'PERSONNALISE' }
    const { page } = await ouvrir(personnalise)
    expect(document.querySelector('.frm-meta').textContent).toBe('Personnalisé3 questions')
    expect(within(page).getByRole('textbox', { name: 'Question 1' }).value).toContain('Les informations reçues')
    voirOrigine()
    const fenetre = await screen.findByRole('dialog', { name: 'Modèle d’origine · Satisfaction à chaud' })
    expect((await within(fenetre).findByRole('article')).textContent).toContain('Version fournie')
    expect(within(fenetre).getAllByRole('button').map((b) => b.textContent)).toEqual(['Rétablir le modèle d’origine', 'Fermer'])
    expect(within(fenetre).getByRole('button', { name: 'Rétablir le modèle d’origine' }).disabled).toBe(false) // SCRUM-241 : actif
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('CA4 : questionnaire « Modèle d’origine » : la fenêtre ne propose que « Fermer »', async () => {
    await ouvrir()
    const fetchMock = vi.mocked(fetch)
    voirOrigine()
    const fenetre = await screen.findByRole('dialog', { name: 'Modèle d’origine · Satisfaction à chaud' })
    await within(fenetre).findByRole('article')
    expect(within(fenetre).getAllByRole('button').map((b) => b.textContent)).toEqual(['Fermer'])
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/formulaires/origine-SATISFACTION_CHAUD/origine'))).toBe(true)
    expect(fetchMock.mock.calls.filter(([, o]) => o?.method && o.method !== 'GET')).toHaveLength(0)
  })

  it('questionnaire créé (sans modèle d’origine) : pas de « Voir le modèle d’origine »', async () => {
    await ouvrir({ ...SATISFACTION, id: 4, code_origine: null, statut: 'CREE', nom: 'Mon point d’étape' })
    expect(document.querySelector('.frm-meta').textContent).toBe('Créé par vous3 questions')
    expect(screen.queryByRole('button', { name: 'Voir le modèle d’origine' })).toBeNull()
  })

  it('quiz : nombre de questions, points et seuil de réussite ; fil d’Ariane « Quiz »', async () => {
    const quiz = { ...SATISFACTION, id: 7, code_origine: null, type: 'QUIZ', nom: 'Quiz Excel', statut: 'CREE',
      nombre_questions: 2, parametres: { seuil: 80 }, contenu: { introduction: '', sections: [{ titre: 'A', questions: [
        { texte: 'Q1', type: 'choix_unique_note', options: ['a', 'b'], points: 1, obligatoire: true },
        { texte: 'Q2', type: 'texte_long_corrige', options: [], points: 2, obligatoire: false }] }] } }
    simulerBackend(quiz)
    afficher('/bibliotheque/quiz/7')
    await screen.findByRole('article', { name: 'Quiz Excel' })
    expect(document.querySelector('.frm-meta').textContent).toBe('Créé par vous2 questions · 3 points · réussite à 80 %')
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Quiz › Quiz Excel')
    expect(screen.getByRole('toolbar', { name: 'Outils du quiz' })).toBeTruthy()
  })

  it('questionnaire introuvable ou d’un autre organisme : message', async () => {
    simulerBackend()
    afficher('/bibliotheque/questionnaires/inconnu')
    expect(await screen.findByText(/Questionnaire introuvable/)).toBeTruthy()
  })
})

describe('Page d’un formulaire : chaque type de réponse a un rendu (SCRUM-236)', () => {
  const question = (type, options = []) => ({ texte: type, type, options, obligatoire: false })
  it.each([
    ['choix_unique', ['A', 'B'], '.pf-options li', 2],
    ['choix_multiple', ['A', 'B', 'C'], '.pf-carre', 3],
    ['echelle_1_5', [], '.pf-echelle-n', 5],
    ['note_0_10', [], '.pf-echelle-n', 11],
    ['oui_non', [], '.pf-options li', 2],
    ['oui_non_precision', [], '.pf-zone', 1],
    ['auto_evaluation_objectifs', [], '.pf-grille tbody tr', 3],
    ['texte_court', [], '.pf-zone-courte', 1],
    ['texte_long', [], '.pf-zone', 1],
    ['nombre', [], '.pf-zone-courte', 1],
    ['choix_unique_note', ['A', 'B'], '.pf-options li', 2],
    ['choix_multiple_note', ['A', 'B'], '.pf-carre', 2],
    ['vrai_faux_note', ['Vrai', 'Faux'], '.pf-options li', 2],
    ['ordre_note', ['1', '2', '3'], '.pf-options li', 3],
    ['niveau_4', ['a', 'b', 'c', 'd'], '.pf-options li', 4],
    ['texte_long_corrige', [], '.pf-zone', 1],
    ['signature', [], '.pf-zone-courte', 1],
  ])('%s', (type, options, selecteur, nombre) => {
    render(<PageFormulaire contenu={{ introduction: '', sections: [{ titre: 'P', questions: [question(type, options)] }] }} nom="Test" />)
    const page = screen.getByRole('article', { name: 'Test' })
    expect(page.querySelectorAll(selecteur)).toHaveLength(nombre)
  })
})
