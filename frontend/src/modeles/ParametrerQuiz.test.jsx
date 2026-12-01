import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-239 « Paramétrer un quiz » (RG51, RG55, RG56, RG57) : GET /formulaires/7/, /variables/ et PUT simulés
const PARAMETRES = { seuil: 70, acquis: 70, en_cours: 50, tentatives: 1, melange: true, correction: true }
const QUIZ = { id: 7, code_origine: null, type: 'QUIZ', nom: 'Quiz Excel', statut: 'CREE', date_maj: null,
  nom_fichier_importe: null, variables: [], nombre_questions: 2, parametres: PARAMETRES,
  contenu: { introduction: '', sections: [{ titre: 'Partie 1', questions: [
    { texte: 'Quelle fonction calcule une moyenne ?', type: 'choix_unique_note', options: ['SOMME', 'MOYENNE', 'MAX'],
      obligatoire: true, bonnes_reponses: [1], points: 1, objectif: 1 },
    { texte: 'Fonctions de texte', type: 'choix_multiple_note', options: ['GAUCHE', 'SOMME', 'DROITE'],
      obligatoire: true, bonnes_reponses: [0], points: 1, objectif: 2 },
  ] }] } }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend(quiz = QUIZ) {
  let enregistre = quiz
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/formulaires/7/')) {
      if (options.method === 'PUT') {
        const { nom, contenu, parametres } = JSON.parse(options.body)
        enregistre = { ...enregistre, nom, contenu, parametres }
      }
      return ok(enregistre)
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrir(quiz) {
  const fetchMock = simulerBackend(quiz)
  const router = createMemoryRouter(routes, { initialEntries: ['/bibliotheque/quiz/7'] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('article', { name: 'Quiz Excel' })
  return { fetchMock, router }
}
const question = (n) => screen.getByRole('textbox', { name: `Question ${n}` }).closest('.pm-question')
const rond = (libelle, n = 1) => within(question(n)).getByRole('button', { name: `Bonne réponse : ${libelle}` })
const resume = () => document.querySelector('.frm-meta').textContent
const panneau = () => screen.getByRole('complementary', { name: 'Outils de modification du quiz' })
const parametre = (nom) => within(panneau()).getByRole('spinbutton', { name: nom })
const enregistrer = () => fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
const puts = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'PUT')

describe('Paramétrer un quiz (SCRUM-239)', () => {
  it('RG55 : les 9 types des quiz dans la barre et dans « Ajouter une question »', async () => {
    await ouvrir()
    const types = ['Choix unique (noté)', 'Choix multiples (noté)', 'Vrai / Faux (noté)', 'Remettre dans l’ordre (noté)',
      'Réponse libre corrigée par le formateur', 'Niveau d’acquisition (grille)', 'Auto-évaluation par objectif',
      'Réponse longue (non notée)', 'Signature']
    expect([...screen.getByRole('combobox', { name: 'Type de réponse de la question 1' }).options].map((o) => o.text)).toEqual(types)
    const ajouter = within(panneau()).getByRole('heading', { name: 'Ajouter une question' }).closest('section')
    expect(within(ajouter).getAllByRole('button').map((b) => b.textContent)).toEqual(types)
  })

  it('CA1 : choix unique : clic sur le rond d’une autre réponse : seule celle-ci reste bonne, surlignée avec « Bonne réponse »', async () => {
    await ouvrir()
    expect(rond('MOYENNE').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(rond('MAX'))
    expect([rond('SOMME'), rond('MOYENNE'), rond('MAX')].map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true'])
    const ligne = screen.getByRole('textbox', { name: 'Réponse 3 de la question 1' }).closest('.pm-option')
    expect(ligne.className).toContain('pm-option-bonne')
    expect(within(ligne).getByText('Bonne réponse')).toBeTruthy()
    expect(screen.getByText('Modifications non enregistrées')).toBeTruthy()
  })

  it('choix multiples : plusieurs bonnes réponses', async () => {
    await ouvrir()
    fireEvent.click(rond('DROITE', 2))
    expect([rond('GAUCHE', 2), rond('DROITE', 2)].map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'true'])
  })

  it('CA2 : question notée sans bonne réponse : message, encadré rouge, rien n’est enregistré', async () => {
    const { fetchMock } = await ouvrir()
    fireEvent.click(rond('GAUCHE', 2)) // retire la seule bonne réponse de la question 2
    enregistrer()
    expect(screen.getAllByRole('alert')[0].textContent).toBe('Indiquez la bonne réponse de la question 2.')
    expect(document.querySelector('.pm-erreur').textContent).toContain('Bonne réponse à indiquer')
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('CA3 : 2 points sur une question : le total des points en haut est mis à jour ; objectif évalué de 1 à 5', async () => {
    await ouvrir()
    expect(resume()).toBe('Créé par vous2 questions · 2 points · réussite à 70 %')
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Points de la question 1' }), { target: { value: '2' } })
    expect(resume()).toContain('2 questions · 3 points · réussite à 70 %')
    const objectif = screen.getByRole('combobox', { name: 'Objectif évalué de la question 2' })
    expect([...objectif.options].map((o) => o.value)).toEqual(['1', '2', '3', '4', '5'])
    expect(objectif.value).toBe('2')
  })

  it('CA4 : seuil à 80 %, enregistrer puis rouvrir : « réussite à 80 % » en haut', async () => {
    const { fetchMock } = await ouvrir()
    expect(within(panneau()).getByRole('heading', { name: 'Paramètres du quiz' })).toBeTruthy()
    expect(['Seuil de réussite (%)', 'Nombre de tentatives', '« Acquis » à partir de (%)', '« En cours d\'acquisition » à partir de (%)']
      .map((nom) => parametre(nom).value)).toEqual(['70', '1', '70', '50'])
    expect(within(panneau()).getAllByRole('switch').map((s) => [s.closest('label').textContent, s.checked]))
      .toEqual([['Mélanger les questions', true], ['Afficher la correction à la fin', true]])
    fireEvent.change(parametre('Seuil de réussite (%)'), { target: { value: '80' } })
    expect(resume()).toContain('réussite à 80 %')
    enregistrer()
    expect(await screen.findByText('Quiz enregistré.')).toBeTruthy()
    expect(JSON.parse(puts(fetchMock)[0][1].body).parametres).toEqual({ ...PARAMETRES, seuil: 80 })
    cleanup()
    const router = createMemoryRouter(routes, { initialEntries: ['/bibliotheque/quiz/7'] })
    render(<RouterProvider router={router} />)
    await screen.findByRole('article', { name: 'Quiz Excel' })
    expect(resume()).toContain('réussite à 80 %')
  })

  it('CA5 : « En cours d’acquisition » à 80 % et « Acquis » à 70 % : message, rien n’est enregistré', async () => {
    const { fetchMock } = await ouvrir()
    fireEvent.change(parametre('« En cours d\'acquisition » à partir de (%)'), { target: { value: '80' } })
    enregistrer()
    expect(screen.getByRole('alert').textContent).toBe('Le palier « En cours d\'acquisition » doit être inférieur au palier « Acquis ».')
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('tentatives à 0 refusées ; interrupteurs mélange et correction enregistrés', async () => {
    const { fetchMock } = await ouvrir()
    fireEvent.change(parametre('Nombre de tentatives'), { target: { value: '0' } })
    enregistrer()
    expect(screen.getByRole('alert').textContent).toBe('Le nombre de tentatives doit être d\'au moins 1.')
    fireEvent.change(parametre('Nombre de tentatives'), { target: { value: '2' } })
    fireEvent.click(within(panneau()).getAllByRole('switch')[0])
    enregistrer()
    await screen.findByText('Quiz enregistré.')
    expect(JSON.parse(puts(fetchMock)[0][1].body).parametres).toMatchObject({ tentatives: 2, melange: false })
  })

  it('vrai / faux : réponses fixes ; remettre dans l’ordre : réponses numérotées ; réponse libre : points sans réponses', async () => {
    await ouvrir()
    fireEvent.change(screen.getByRole('combobox', { name: 'Type de réponse de la question 1' }), { target: { value: 'vrai_faux_note' } })
    expect([screen.getByRole('textbox', { name: 'Réponse 1 de la question 1' }).disabled,
      screen.getByRole('textbox', { name: 'Réponse 1 de la question 1' }).value]).toEqual([true, 'Vrai'])
    expect(screen.queryByRole('button', { name: 'Supprimer la réponse 1' })).toBeTruthy() // celle de la question 2
    fireEvent.change(screen.getByRole('combobox', { name: 'Type de réponse de la question 2' }), { target: { value: 'ordre_note' } })
    const question2 = question(2)
    expect([...question2.querySelectorAll('.pm-ordre')].map((o) => o.textContent)).toEqual(['1', '2', '3'])
    expect(within(question2).queryByRole('button', { name: /^Bonne réponse/ })).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: 'Type de réponse de la question 2' }), { target: { value: 'texte_long_corrige' } })
    expect(screen.getByRole('spinbutton', { name: 'Points de la question 2' }).value).toBe('1')
  })

  it('aperçu (ce que voit le répondant) : jamais la bonne réponse', async () => {
    await ouvrir()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aperçu avec des données d’exemple' }))
    const apercu = screen.getByRole('article', { name: 'Quiz Excel (aperçu)' })
    expect(within(apercu).queryByText('Bonne réponse')).toBeNull()
  })

  it('questionnaire : pas de points, pas de rond, pas de « Paramètres du quiz »', async () => {
    simulerBackend()
    const questionnaire = { ...QUIZ, id: 8, type: 'QUESTIONNAIRE', nom: 'Accueil', parametres: null, contenu: { introduction: '',
      sections: [{ titre: 'A', questions: [{ texte: 'Q', type: 'choix_unique', options: ['a', 'b'], obligatoire: true }] }] } }
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      if (url.endsWith('/formulaires/8/')) return ok(questionnaire)
      return ok([])
    })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/bibliotheque/questionnaires/8'] })} />)
    await screen.findByRole('article', { name: 'Accueil' })
    expect(screen.queryByRole('spinbutton', { name: /Points/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Bonne réponse/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Paramètres du quiz' })).toBeNull()
    await waitFor(() => expect(document.querySelector('.frm-meta').textContent).toBe('Créé par vous1 question'))
  })
})
