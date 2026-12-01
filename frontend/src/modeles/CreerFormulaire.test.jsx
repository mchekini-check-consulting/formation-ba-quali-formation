import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-238 « Créer un questionnaire ou un quiz » (RG41, RG47, RG51, RG53, RG53 ter, RG54) : GET /formulaires/…,
// /variables/ et POST /formulaires/ simulés
const question = (texte) => ({ texte, type: 'echelle_1_5', options: [], obligatoire: true })
const SATISFACTION = { id: 'origine-SATISFACTION_CHAUD', code_origine: 'SATISFACTION_CHAUD', type: 'QUESTIONNAIRE',
  nom: 'Satisfaction à chaud', statut: 'ORIGINE', date_maj: null, nom_fichier_importe: null, variables: [],
  nombre_questions: 1, parametres: null, contenu: { introduction: '', sections: [{ titre: '1. Avant', questions: [question('Clair ?')] }] } }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ quiz = [], post } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: [SATISFACTION] })
    if (url.endsWith('/formulaires/?type=QUIZ')) return ok({ formulaires: quiz })
    if (url.endsWith('/formulaires/') && options.method === 'POST') {
      if (post) return post()
      const corps = JSON.parse(options.body)
      return ok({ ...SATISFACTION, ...corps, id: 21, code_origine: null, statut: 'CREE' }, 201)
    }
    if (url.endsWith('/formulaires/origine-SATISFACTION_CHAUD/')) return ok(SATISFACTION)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse, options) {
  const fetchMock = simulerBackend(options)
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return { fetchMock, router }
}
const champ = (nom) => screen.getByRole('textbox', { name: nom })
const ecrire = (nom, valeur) => fireEvent.change(champ(nom), { target: { value: valeur } })
const ecritures = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => ['POST', 'PUT'].includes(o?.method))
const boutonCreer = () => screen.queryByRole('button', { name: 'Créer un questionnaire' })
const remplir = () => {
  ecrire('Titre', 'Questionnaire d’accueil')
  ecrire('Question 1', 'Comment avez-vous connu la formation ?')
  ecrire('Réponse 1 de la question 1', 'Internet')
  ecrire('Réponse 2 de la question 1', 'Bouche-à-oreille')
}

describe('Créer un questionnaire ou un quiz (SCRUM-238)', () => {
  it('CA1 : « + Créer un questionnaire » ouvre une page vide, titre « Nouveau questionnaire » sélectionné, une question ; pas de bouton Créer', async () => {
    const { router } = afficher('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(boutonCreer())
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires/nouveau'))
    const titre = await screen.findByRole('textbox', { name: 'Titre' })
    expect(titre.value).toBe('Nouveau questionnaire')
    await waitFor(() => expect(document.activeElement).toBe(titre))
    expect([titre.selectionStart, titre.selectionEnd]).toEqual([0, 'Nouveau questionnaire'.length])
    expect(titre.disabled).toBe(false)
    expect(document.querySelector('.frm-meta').textContent).toBe('Nouveau1 question')
    expect(champ('Titre de la partie 1').value).toBe('Partie 1')
    expect([champ('Question 1').value, champ('Réponse 1 de la question 1').value, champ('Réponse 2 de la question 1').value]).toEqual(['', '', ''])
    expect(screen.getByRole('combobox', { name: 'Type de réponse de la question 1' }).value).toBe('choix_unique')
    expect(boutonCreer()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Voir le modèle d’origine' })).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Questionnaires › Nouveau questionnaire')
  })

  it('CA2 : enregistrer sans changer le titre : « Donnez un titre à votre questionnaire avant d’enregistrer. », rien n’est créé', async () => {
    const { fetchMock } = afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('textbox', { name: 'Titre' })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getAllByRole('alert')[0].textContent).toBe('Donnez un titre à votre questionnaire avant d\'enregistrer.')
    expect(ecritures(fetchMock)).toHaveLength(0)
  })

  it('CA3 : liste des questionnaires sans bouton « Créer » en haut ; il est dans chaque questionnaire ouvert', async () => {
    afficher('/bibliotheque/questionnaires')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    expect(screen.queryByRole('button', { name: /Créer/ })).toBeNull()
    cleanup()
    afficher('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    expect(boutonCreer()).toBeTruthy()
  })

  it('CA4 : rubrique Quiz vide, « Créer un quiz » : une page de quiz vide (question « Choix unique (noté) »)', async () => {
    const { router } = afficher('/bibliotheque/quiz')
    fireEvent.click(await screen.findByRole('button', { name: /^Créer un quiz\s*À partir de zéro$/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/quiz/nouveau'))
    expect((await screen.findByRole('textbox', { name: 'Titre' })).value).toBe('Nouveau quiz')
    const type = screen.getByRole('combobox', { name: 'Type de réponse de la question 1' })
    expect([type.value, type.selectedOptions[0].text]).toEqual(['choix_unique_note', 'Choix unique (noté)'])
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Quiz › Nouveau quiz')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getAllByRole('alert')[0].textContent).toBe('Donnez un titre à votre quiz avant d\'enregistrer.')
  })

  it('RG41 : avec des quiz, « Créer un quiz » en haut à droite et « + Créer un quiz » dans un quiz ouvert', async () => {
    const quiz = { ...SATISFACTION, id: 7, code_origine: null, type: 'QUIZ', nom: 'Quiz Excel', statut: 'CREE' }
    const { router } = afficher('/bibliotheque/quiz', { quiz: [quiz] })
    await screen.findByRole('article', { name: 'Quiz Excel' })
    fireEvent.click(within(document.querySelector('.frm-barre-actions')).getByRole('button', { name: 'Créer un quiz' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/quiz/nouveau'))
  })

  it('CA5 : nouveau questionnaire complet enregistré : POST, retour à la liste, « Questionnaire « … » créé. »', async () => {
    const { fetchMock, router } = afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('textbox', { name: 'Titre' })
    remplir()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Questionnaire d’accueil')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Questionnaire « Questionnaire d’accueil » créé.')).toBeTruthy()
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
    expect(screen.queryByRole('dialog')).toBeNull()
    const [[adresse, options]] = ecritures(fetchMock)
    expect([adresse.endsWith('/formulaires/'), options.method]).toEqual([true, 'POST'])
    const corps = JSON.parse(options.body)
    expect([corps.type, corps.nom, corps.contenu.sections[0].questions[0].options]).toEqual(['QUESTIONNAIRE', 'Questionnaire d’accueil', ['Internet', 'Bouche-à-oreille']])
    expect(corps).not.toHaveProperty('formation') // RG53 ter : toujours dans la Bibliothèque
  })

  it('CA5 : brouillon modifié puis quitté : « Le questionnaire ne sera pas créé. », rien n’est créé', async () => {
    const { fetchMock, router } = afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('textbox', { name: 'Titre' })
    remplir()
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' })
    expect(fenetre.textContent).toContain('Le questionnaire ne sera pas créé.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
    expect(ecritures(fetchMock)).toHaveLength(0)
  })

  it('RG53 ter : brouillon non modifié : « ← Retour » quitte sans fenêtre', async () => {
    const { router } = afficher('/bibliotheque/questionnaires/nouveau')
    await screen.findByRole('textbox', { name: 'Titre' })
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('refus du serveur : son message, on reste sur la page', async () => {
    const { router } = afficher('/bibliotheque/questionnaires/nouveau', {
      post: () => ok({ code: 'FORMULAIRE_INVALIDE', detail: 'La question 1 n\'a pas de texte.', question: 1 }, 400) })
    await screen.findByRole('textbox', { name: 'Titre' })
    remplir()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect((await screen.findByRole('alert')).textContent).toBe('La question 1 n\'a pas de texte.')
    expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires/nouveau')
  })

  it('CA6 : « Satisfaction à chaud » modifié, « + Créer un questionnaire » : fenêtre ; quitter ouvre une page vide sans rien enregistrer', async () => {
    const { fetchMock, router } = afficher('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    ecrire('Question 1', 'Modifiée')
    fireEvent.click(boutonCreer())
    const fenetre = await screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' })
    expect(fenetre.textContent).toContain('Vos modifications seront perdues. Un nouveau questionnaire vide va s’ouvrir.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Continuer' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires/origine-SATISFACTION_CHAUD')
    fireEvent.click(boutonCreer())
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires/nouveau'))
    expect((await screen.findByRole('textbox', { name: 'Titre' })).value).toBe('Nouveau questionnaire')
    expect(ecritures(fetchMock)).toHaveLength(0)
  })
})
