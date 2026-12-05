import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-266 « Modifier la feuille d'émargement » : retirer, ajouter un apprenant, changer de formateur, suivi des
// modifications ; rien sur une feuille clôturée ni sur l'écran formateur. API simulée.
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

const PAUL = { id: 1, nom: 'Paul Garnier', signature: null }
const INES = { id: 2, nom: 'Inès Moreau', signature: null }
const feuille = (statut, autres = {}) => ({
  id: 4, date: '2026-12-07', periode: 'MATIN', periode_libelle: 'Matin', heure_debut: '9h00', heure_fin: '12h30',
  lieu: 'En salle · Lyon', distanciel: false, formateur: 'Nadia Benali', remplacant: false, statut, attendus: 2,
  signes: 0, lancement_possible: false, lancement_a_partir_de: '8h45', formation: 'Excel intermédiaire',
  date_libelle: '07/12/2026', session_id: 5, organisme: { nom: 'Centre', nda: '', adresse: 'Lyon' },
  apprenants: [PAUL, INES], signature_formateur: null, chemin_remplacant: null,
  modifiable: { apprenants: ['A_VENIR', 'A_LANCER', 'EN_COURS'].includes(statut), formateur: ['A_VENIR', 'A_LANCER'].includes(statut) },
  modifications: [], ...autres,
})
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const LE = '2026-12-05T08:03:00Z'

function simulerBackend(depart = feuille('A_LANCER'), refus = {}) {
  let actuelle = depart
  const fetchMock = vi.fn(async (url, options = {}) => {
    const post = options.method === 'POST'
    const corps = post ? JSON.parse(options.body) : null
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/emails/verification')) return ok({ erreur: null, suggestion: corps.email.endsWith('@gmial.com') ? 'julie@gmail.com' : null })
    if (url.endsWith('/entreprises/')) return ok([{ id: 7, raison_sociale: 'Cobalt Industrie' }])
    if (url.includes('/retirer')) {
      if (refus.retirer) return ok(refus.retirer, 400)
      actuelle = { ...actuelle, apprenants: [INES], modifications: [{ texte: 'Paul Garnier · retiré de la feuille', par: 'Camille Leroy', le: LE }] }
      return ok({ ...actuelle, message: 'Paul Garnier a été retiré de la feuille.' })
    }
    if (url.includes('/apprenants/?q=')) {
      return ok({ apprenants: [{ id: 3, nom: 'Léa Durand', inscrit: false, detail: 'Particulier' }] })
    }
    if (url.endsWith('/apprenants/') && post) {
      if (refus.ajouter) return ok(refus.ajouter, 400)
      const nom = corps.creer ? corps.creer.nom_complet : 'Léa Durand'
      actuelle = { ...actuelle, apprenants: [PAUL, INES, { id: 3, nom, signature: null }] }
      return ok({ ...actuelle, message: `${nom} a été inscrit à la session et ajouté à la feuille.` })
    }
    if (url.includes('/formateur/?q=')) return ok({ formateurs: [{ id: 9, nom: 'Zoé Vidal', de_la_session: true, detail: 'Salarié' }] })
    if (url.endsWith('/formateur/') && post) {
      const nom = corps.creer ? corps.creer.nom_complet : 'Zoé Vidal'
      actuelle = { ...actuelle, formateur: nom, remplacant: true }
      return ok({ ...actuelle, message: `${nom} assure cette demi-journée. Son lien pour cette demi-journée lui a été envoyé.` })
    }
    if (url.includes('/emargement/formateur/')) return ok(actuelle)
    if (url.endsWith('/sessions/5/emargement/4/')) return ok(actuelle)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirFeuille(adresse = '/sessions/5/emargement/4') {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)
  return screen.findByRole('article', { name: /Feuille d’émargement/ })
}
const ligne = (page, nom) => within(page).getByRole('cell', { name: nom }).closest('tr')
const postes = (fetchMock, morceau) => fetchMock.mock.calls.filter(([u, o]) => u.includes(morceau) && o?.method === 'POST')

describe('Retirer un apprenant (SCRUM-266, RG-E44)', () => {
  it('CA1 : menu ⋯ › « Retirer de la feuille » › confirmation : il disparaît de la feuille', async () => {
    const fetchMock = simulerBackend()
    const page = await ouvrirFeuille()
    fireEvent.click(within(ligne(page, 'Paul Garnier')).getByRole('button', { name: 'Actions pour Paul Garnier' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retirer de la feuille' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Retirer Paul Garnier de cette feuille ?' })
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Annuler' }))
    expect(postes(fetchMock, '/retirer')).toHaveLength(0)
    fireEvent.click(within(ligne(page, 'Paul Garnier')).getByRole('button', { name: 'Actions pour Paul Garnier' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retirer de la feuille' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retirer' }))
    expect(await screen.findByText('Paul Garnier a été retiré de la feuille.')).toBeTruthy()
    expect(within(page).queryByRole('cell', { name: 'Paul Garnier' })).toBeNull()
    expect(postes(fetchMock, '/apprenants/1/retirer')).toHaveLength(1)
  })

  it('CA2 : refus du serveur (dernier apprenant, déjà signé) : message', async () => {
    simulerBackend(feuille('A_LANCER'), { retirer: { code: 'DERNIER_APPRENANT', detail: 'Gardez au moins un apprenant sur la feuille.' } })
    const page = await ouvrirFeuille()
    fireEvent.click(within(ligne(page, 'Inès Moreau')).getByRole('button', { name: 'Actions pour Inès Moreau' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retirer de la feuille' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retirer' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Gardez au moins un apprenant sur la feuille.')
  })
})

describe('Ajouter un apprenant (SCRUM-266, RG-E45)', () => {
  it('CA4 : recherche (2 lettres) : « sera inscrit à la session » ; le choisir l’ajoute', async () => {
    const fetchMock = simulerBackend()
    await ouvrirFeuille()
    fireEvent.click(screen.getByRole('button', { name: '+ Ajouter un apprenant' }))
    const champ = screen.getByLabelText('Ajouter un apprenant')
    expect(screen.getByText('Tapez au moins 2 lettres du nom ou du prénom.')).toBeTruthy()
    fireEvent.change(champ, { target: { value: 'lé' } })
    const lea = await screen.findByRole('button', { name: /Léa Durand/ })
    expect(lea.textContent).toContain('Particulier · sera inscrit à la session')
    fireEvent.click(lea)
    expect(await screen.findByText('Léa Durand a été inscrit à la session et ajouté à la feuille.')).toBeTruthy()
    expect(JSON.parse(postes(fetchMock, '/apprenants/')[0][1].body)).toEqual({ apprenant: 3 })
    expect(screen.queryByLabelText('Ajouter un apprenant')).toBeNull() // panneau refermé
  })

  it('CA5 : « Créer « Prénom Nom » » : e-mail et entreprise ; suggestion « Vouliez-vous dire… ? »', async () => {
    const fetchMock = simulerBackend()
    await ouvrirFeuille()
    fireEvent.click(screen.getByRole('button', { name: '+ Ajouter un apprenant' }))
    fireEvent.change(screen.getByLabelText('Ajouter un apprenant'), { target: { value: 'Julie Martin' } })
    fireEvent.click(await screen.findByRole('button', { name: /Créer « Julie Martin »/ }))
    expect(screen.getByText(/Elle sera inscrite à la session et ajoutée à la feuille/)).toBeTruthy()
    const email = screen.getByLabelText('E-mail')
    fireEvent.change(email, { target: { value: 'julie@gmial.com' } })
    fireEvent.blur(email)
    fireEvent.click(await screen.findByRole('button', { name: 'julie@gmail.com' }))
    expect(email.value).toBe('julie@gmail.com')
    await waitFor(() => expect(within(screen.getByLabelText('Entreprise ou statut')).getAllByRole('option')).toHaveLength(2))
    fireEvent.change(screen.getByLabelText('Entreprise ou statut'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Inscrire et ajouter à la feuille' }))
    expect(await screen.findByText('Julie Martin a été inscrit à la session et ajouté à la feuille.')).toBeTruthy()
    expect(JSON.parse(postes(fetchMock, '/apprenants/')[0][1].body))
      .toEqual({ creer: { nom_complet: 'Julie Martin', email: 'julie@gmail.com', entreprise: '7' } })
  })

  it('CA5 : e-mail refusé par le serveur : message dans le panneau, rien n’est ajouté', async () => {
    simulerBackend(feuille('A_LANCER'), { ajouter: { code: 'EMAIL_INVALIDE', detail: 'Indiquez un e-mail valide : l’apprenant en a besoin pour signer.' } })
    await ouvrirFeuille()
    fireEvent.click(screen.getByRole('button', { name: '+ Ajouter un apprenant' }))
    fireEvent.change(screen.getByLabelText('Ajouter un apprenant'), { target: { value: 'Julie Martin' } })
    fireEvent.click(await screen.findByRole('button', { name: /Créer « Julie Martin »/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Inscrire et ajouter à la feuille' }))
    expect((await screen.findAllByText('Indiquez un e-mail valide : l’apprenant en a besoin pour signer.')).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Inscrire et ajouter à la feuille' })).toBeTruthy()
  })
})

describe('Changer de formateur (SCRUM-266, RG-E48)', () => {
  it('CA6 : sur une feuille à lancer : « Changer de formateur » ; le remplaçant porte la mention', async () => {
    const fetchMock = simulerBackend()
    const page = await ouvrirFeuille()
    fireEvent.click(within(page).getByRole('button', { name: 'Actions pour le formateur' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Changer de formateur' }))
    fireEvent.change(screen.getByLabelText('Changer de formateur pour cette demi-journée'), { target: { value: 'zo' } })
    const zoe = await screen.findByRole('button', { name: /Zoé Vidal/ })
    expect(zoe.textContent).toContain('Salarié · formateur de la session')
    fireEvent.click(zoe)
    expect(await screen.findByText(/Zoé Vidal assure cette demi-journée/)).toBeTruthy()
    expect(within(ligne(page, /Zoé Vidal/)).getByText('Remplaçant')).toBeTruthy()
    expect(JSON.parse(postes(fetchMock, '/formateur/')[0][1].body)).toEqual({ formateur: 9 })
  })

  it('créer un formateur : e-mail obligatoire, « Créer et le mettre sur la feuille »', async () => {
    const fetchMock = simulerBackend()
    const page = await ouvrirFeuille()
    fireEvent.click(within(page).getByRole('button', { name: 'Actions pour le formateur' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Changer de formateur' }))
    fireEvent.change(screen.getByLabelText('Changer de formateur pour cette demi-journée'), { target: { value: 'Hugo Petit' } })
    fireEvent.click(await screen.findByRole('button', { name: /Créer « Hugo Petit »/ }))
    expect(screen.getByText(/Il recevra son lien pour lancer l’émargement/)).toBeTruthy()
    expect(screen.queryByLabelText('Entreprise ou statut')).toBeNull()
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'hugo@exemple.fr' } })
    fireEvent.click(screen.getByRole('button', { name: 'Créer et le mettre sur la feuille' }))
    await screen.findByText(/Hugo Petit assure cette demi-journée/)
    expect(JSON.parse(postes(fetchMock, '/formateur/')[0][1].body)).toEqual({ creer: { nom_complet: 'Hugo Petit', email: 'hugo@exemple.fr' } })
  })

  it('CA8 : feuille en cours : retirer et ajouter un apprenant, mais pas changer de formateur', async () => {
    simulerBackend(feuille('EN_COURS'))
    const page = await ouvrirFeuille()
    expect(within(page).getByRole('button', { name: '+ Ajouter un apprenant' })).toBeTruthy()
    expect(within(page).getByRole('button', { name: 'Actions pour Paul Garnier' })).toBeTruthy()
    expect(within(page).queryByRole('button', { name: 'Actions pour le formateur' })).toBeNull()
    expect(within(page).getByTitle('La feuille est lancée : le formateur ne peut plus changer')).toBeTruthy()
  })
})

describe('Ce qui ne se modifie pas (SCRUM-266)', () => {
  it('CA9 : feuille clôturée : aucune modification proposée', async () => {
    simulerBackend(feuille('CLOTUREE'))
    const page = await ouvrirFeuille()
    expect(within(page).queryByRole('button', { name: /Ajouter un apprenant|Actions pour/ })).toBeNull()
  })

  it('CA10 : la partie « Modifications » montre qui et quand', async () => {
    simulerBackend(feuille('A_LANCER', { modifications: [{ texte: 'Paul Garnier · retiré de la feuille', par: 'Camille Leroy', le: LE }] }))
    await ouvrirFeuille()
    const modifs = screen.getByRole('region', { name: 'Modifications' })
    expect(modifs.textContent).toContain('Paul Garnier · retiré de la feuille')
    expect(modifs.textContent).toContain('Camille Leroy')
  })

  it('CA11 : l’écran formateur ne propose aucune de ces modifications', async () => {
    simulerBackend()
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/emargement/formateur/lien/4'] })} />)
    await screen.findByRole('heading', { name: /Écran formateur/ })
    expect(screen.queryByRole('button', { name: /Ajouter un apprenant|Actions pour|Retirer|Changer de formateur/ })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Modifications' })).toBeNull()
  })
})
