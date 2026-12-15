import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { datesSession, lignesActions, sessionsDistinctes } from './actions'
import { BlocActions } from './BlocActions'

// SCRUM-282 : bloc « Actions à traiter » calculé par le serveur (GET /tableau-de-bord/actions) : lignes, ligne à 0
// masquée, « Tout est à jour », boutons vers une session (RG12) ou vers la fenêtre de liste, attente et erreur

const session = (id, intitule = `Formation ${id}`, debut = '2026-12-07', fin = '2026-12-08') => ({ id, intitule, date_debut: debut, date_fin: fin })
const element = (s, onglet = 'documents', nom = 'Convocation', detail = 'Envoi non parti') => ({ session: s, nom, detail, onglet, lien: `/sessions/${s.id}` })
const ORDRE = ['envois-echec', 'documents-manquants', 'envoi-retard', 'signatures-attente', 'emargement-cloturer', 'sessions-peu-remplies']
// Réponse du serveur : {code: [éléments]} pour les catégories non vides, les autres à 0
const reponse = (elements = {}) => {
  const categories = ORDRE.map((code) => ({ code, nombre: (elements[code] || []).length, elements: elements[code] || [] }))
  return { total: categories.reduce((t, c) => t + c.nombre, 0), categories }
}

let serveur
beforeEach(() => {
  serveur = { ok: true, corps: reponse() }
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (serveur.attente) return new Promise(() => {})
    return serveur.ok ? { ok: true, status: 200, json: async () => serveur.corps } : { ok: false, status: 500, json: async () => ({}) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// Bloc seul sous un routeur : la fiche d'une session (/sessions/:id) montre l'onglet demandé
function afficher() {
  const Fiche = () => null
  const router = createMemoryRouter([
    { path: '/tableau-de-bord', element: <BlocActions /> },
    { path: '/sessions/:id', element: <Fiche /> },
  ], { initialEntries: ['/tableau-de-bord'] })
  render(<RouterProvider router={router} />)
  return router
}
const bloc = () => screen.getByRole('region', { name: 'Actions à traiter' })
const texte = (e) => e.textContent.replace(/\s/g, ' ')
const lignes = () => within(bloc()).findAllByRole('listitem')

describe('Affichage des lignes', () => {
  it('une ligne par catégorie non vide, dans l’ordre du serveur ; titres au singulier ou au pluriel ; total = somme des lignes', async () => {
    serveur.corps = reponse({
      'envois-echec': [element(session(1)), element(session(2))],
      'envoi-retard': [element(session(1))],
      'sessions-peu-remplies': [element(session(3), 'apercu', 'Formation 3', '4 inscrits sur 10 places')],
    })
    afficher()
    expect((await lignes()).map(texte)).toEqual([
      '2Envois en échecAdresse e-mail à vérifierCorriger',
      '1Envoi en retardDate conseillée dépasséeVoir',
      '1Session peu remplieMoins de la moitié des places prisesVoir',
    ])
    expect(bloc().querySelector('.tdb-total').textContent).toBe('4')
    expect(bloc().querySelector('.tdb-total').getAttribute('aria-label')).toBe('4 actions')
    const [echec, ...autres] = await lignes()
    expect(echec.classList.contains('urgent')).toBe(true) // RG46
    expect(autres.some((l) => l.classList.contains('urgent'))).toBe(false)
    expect(bloc().getAttribute('aria-busy')).toBe('false')
  })

  it('RG47 : une ligne à 0 disparaît', async () => {
    serveur.corps = reponse({ 'signatures-attente': [element(session(1), 'documents', 'Convention', 'HiTech')] })
    afficher()
    expect((await lignes()).map(texte)).toEqual(['1Signature en attenteConventions non signéesRelancer'])
    expect(within(bloc()).queryByText(/Envois? en échec/)).toBeNull()
  })

  it('RG47 : aucune action : « Tout est à jour » avec une icône de validation, total 0', async () => {
    afficher()
    const aJour = await within(bloc()).findByText('Tout est à jour')
    expect(aJour.querySelector('svg')).not.toBeNull()
    expect(within(bloc()).queryAllByRole('listitem')).toHaveLength(0)
    expect(bloc().querySelector('.tdb-total').textContent).toBe('0')
    expect(bloc().querySelector('.tdb-total').classList.contains('a-jour')).toBe(true) // en vert, pas en rouge
  })
})

describe('RG12 : où mènent les boutons', () => {
  it('une seule session : la fiche de la session s’ouvre directement sur le bon onglet', async () => {
    serveur.corps = reponse({ 'emargement-cloturer': [element(session(7), 'emargement', 'Émargement du 14/12/2026', 'Matin'),
      element(session(7), 'emargement', 'Émargement du 14/12/2026', 'Après-midi')] })
    const router = afficher()
    await lignes()
    fireEvent.click(screen.getByRole('button', { name: 'Clôturer : Émargements à clôturer' }))
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sessions/7'))
    expect(router.state.location.state).toEqual({ onglet: 'emargement' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('session peu remplie : la fiche s’ouvre sur l’Aperçu', async () => {
    serveur.corps = reponse({ 'sessions-peu-remplies': [element(session(4), 'apercu', 'Formation 4', '4 inscrits sur 10 places')] })
    const router = afficher()
    await lignes()
    fireEvent.click(screen.getByRole('button', { name: 'Voir : Session peu remplie' }))
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sessions/4'))
    expect(router.state.location.state).toEqual({ onglet: 'apercu' })
  })

  it('plusieurs sessions : une fenêtre liste les éléments ; un clic sur une ligne ouvre la fiche de sa session', async () => {
    serveur.corps = reponse({ 'envois-echec': [
      element(session(1, 'Excel avancé', '2026-12-07', '2026-12-08'), 'documents', 'Convocation', 'Adresse e-mail invalide'),
      element(session(2, 'Management', '2026-12-10', '2026-12-10'), 'documents', 'Convention de formation', 'Envoi non parti'),
    ] })
    const router = afficher()
    await lignes()
    fireEvent.click(screen.getByRole('button', { name: 'Corriger : Envois en échec' }))
    const fenetre = screen.getByRole('dialog', { name: '2 Envois en échec' })
    const choix = within(fenetre).getAllByRole('listitem').map(texte)
    expect(choix).toEqual(['Excel avancédu 07/12/2026 au 08/12/2026Convocation · Adresse e-mail invalide',
      'Managementle 10/12/2026Convention de formation · Envoi non parti'])
    expect(router.state.location.pathname).toBe('/tableau-de-bord')
    fireEvent.click(within(fenetre).getByRole('button', { name: /^Management/ }))
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sessions/2'))
    expect(router.state.location.state).toEqual({ onglet: 'documents' })
  })

  it('la fenêtre se ferme avec « Fermer » sans changer de page', async () => {
    serveur.corps = reponse({ 'documents-manquants': [element(session(1)), element(session(2))] })
    const router = afficher()
    await lignes()
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter : Documents manquants' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(router.state.location.pathname).toBe('/tableau-de-bord')
  })
})

describe('Chargement et erreur', () => {
  it('pendant le chargement : attente discrète dans le bloc, sans total', () => {
    serveur.attente = true
    afficher()
    expect(bloc().getAttribute('aria-busy')).toBe('true')
    expect(within(bloc()).getByText('Chargement des actions…')).toBeTruthy()
    expect(bloc().querySelector('.tdb-total')).toBeNull()
  })

  it('en cas d’erreur : message simple dans le bloc', async () => {
    serveur.ok = false
    afficher()
    expect((await within(bloc()).findByRole('alert')).textContent).toBe('Actions indisponibles pour le moment')
    expect(bloc().querySelector('.tdb-total')).toBeNull()
  })
})

describe('Fonctions d’affichage', () => {
  it('lignesActions : catégories non vides et connues, titre au singulier ou au pluriel', () => {
    const lignes = lignesActions({ categories: [{ code: 'envoi-retard', nombre: 2, elements: [] }, { code: 'inconnue', nombre: 3, elements: [] },
      { code: 'envois-echec', nombre: 0, elements: [] }] })
    expect(lignes.map((l) => [l.code, l.titre, l.bouton])).toEqual([['envoi-retard', 'Envois en retard', 'Voir']])
    expect(lignesActions(null)).toEqual([])
  })

  it('sessionsDistinctes et datesSession', () => {
    expect(sessionsDistinctes([element(session(1)), element(session(1)), element(session(2))])).toEqual([1, 2])
    expect(datesSession(session(1, 'X', '2026-12-07', '2026-12-09'))).toBe('du 07/12/2026 au 09/12/2026')
    expect(datesSession(session(1, 'X', '2026-12-07', '2026-12-07'))).toBe('le 07/12/2026')
  })
})
