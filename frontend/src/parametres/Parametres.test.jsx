import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { EtatTuile } from './Parametres'
import { texteACompleter } from './rubriques'
import { dateDuTest, motifEchec, resultatDuTest } from './serviceYousign'

// SCRUM-248 « Connecter l'application à Yousign (sandbox) » : page Paramètres, carte « Signature électronique
// (Yousign) » ; GET /yousign/ et POST /yousign/test simulés
const CONNEXION = { connecte: true, environnement: 'Sandbox', adresse_api: 'https://api-sandbox.yousign.app/v3' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ connexion = CONNEXION, test = { statut: 'REUSSI', motif: null, date: '2026-12-02T14:05:00Z' },
  lecture = null, role, facturation = ok({ complet: false }) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', role })
    if (url.endsWith('/organisme/facturation/etat/')) return facturation
    if (url.endsWith('/yousign/test') && options.method === 'POST') return typeof test === 'function' ? test() : ok(test)
    if (url.endsWith('/yousign/')) return lecture || ok(connexion)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function afficher(options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/signature-electronique'] })} />)
  const carte = await screen.findByRole('region', { name: 'Signature électronique (Yousign)' })
  await within(carte).findByText('Connexion')
  return { carte, fetchMock }
}
const valeur = (carte, terme) => within(carte).getByText(terme).nextElementSibling

describe('Paramètres : connexion à Yousign (SCRUM-248)', () => {
  it('la carte de la maquette : Connecté, Sandbox, adresse de l’API, sans webhook ni clé', async () => {
    const { carte } = await afficher()
    expect(screen.getByRole('heading', { level: 1, name: 'Paramètres' })).toBeTruthy()
    expect(valeur(carte, 'Connexion').textContent).toBe('Connecté')
    expect(valeur(carte, 'Connexion').firstChild.className).toContain('par-ok')
    expect(valeur(carte, 'Environnement').textContent).toContain('Sandbox (test)')
    expect(valeur(carte, 'Clé API').textContent).toContain('YOUSIGN_API_KEY')
    expect(valeur(carte, 'Adresse de l’API').textContent).toBe('https://api-sandbox.yousign.app/v3')
    expect(within(carte).queryByText('Webhook')).toBeNull() // pas de webhook (décision métier)
    expect(valeur(carte, 'Dernier test').textContent).toBe('Pas encore testé')
  })

  it('CA4 : « Tester la connexion » réussi : le résultat et la date s’affichent', async () => {
    const { carte, fetchMock } = await afficher()
    fireEvent.click(within(carte).getByRole('button', { name: 'Tester la connexion' }))
    expect(await within(carte).findByText('02/12/2026 à 14:05 · réussi')).toBeTruthy()
    expect(within(carte).getByRole('status').textContent).toBe('02/12/2026 à 14:05 · réussi')
    expect(fetchMock.mock.calls.some(([u, o]) => u.endsWith('/yousign/test') && o.method === 'POST')).toBe(true)
  })

  it('CA4 : échec : le résultat, son motif et la date s’affichent, la connexion passe à « Non connecté »', async () => {
    const { carte } = await afficher({ test: { statut: 'ECHEC', motif: 'CLE_REFUSEE', date: '2026-12-02T09:30:00Z' } })
    fireEvent.click(within(carte).getByRole('button', { name: 'Tester la connexion' }))
    expect(await within(carte).findByText('02/12/2026 à 09:30 · échec : la clé API est refusée par Yousign.')).toBeTruthy()
    expect(valeur(carte, 'Connexion').textContent).toBe('Non connecté')
    expect(valeur(carte, 'Connexion').firstChild.className).toContain('par-ko')
  })

  it('CA2 : variable manquante : « Non connecté », adresse non renseignée', async () => {
    const { carte } = await afficher({ connexion: { ...CONNEXION, connecte: false, environnement: null, adresse_api: null } })
    expect(valeur(carte, 'Connexion').textContent).toBe('Non connecté')
    expect(valeur(carte, 'Adresse de l’API').textContent).toBe('Non renseignée')
  })

  it('adresse de production : « Production », sans la mention des données de test', async () => {
    const { carte } = await afficher({ connexion: { ...CONNEXION, environnement: 'Production', adresse_api: 'https://api.yousign.app/v3' } })
    expect(valeur(carte, 'Environnement').textContent).toBe('Production')
  })

  it('bouton désactivé pendant le test ; erreur du serveur affichée', async () => {
    let repondre
    const { carte } = await afficher({ test: () => new Promise((r) => { repondre = r }) })
    fireEvent.click(within(carte).getByRole('button', { name: 'Tester la connexion' }))
    const bouton = await within(carte).findByRole('button', { name: 'Test en cours…' })
    expect(bouton.disabled).toBe(true)
    repondre(ok({ code: 'NON_CONNECTE', detail: 'Vous n\'êtes pas connecté.' }, 401))
    expect(await within(carte).findByRole('alert')).toBeTruthy()
    expect(within(carte).getByRole('alert').textContent).toBe('Vous n\'êtes pas connecté.')
    expect(within(carte).getByRole('button', { name: 'Tester la connexion' }).disabled).toBe(false)
  })

  it('serveur injoignable au chargement : message clair', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      throw new TypeError('réseau')
    }))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/signature-electronique'] })} />)
    // SCRUM-263 : la carte Émargement affiche aussi son propre message
    expect((await screen.findAllByRole('alert')).map((a) => a.textContent))
      .toContain('Le serveur ne répond pas : vérifiez que le backend est lancé.')
    expect(screen.getByRole('button', { name: 'Tester la connexion' }).disabled).toBe(true)
  })

  it('lecture refusée sans message : message par défaut', async () => {
    simulerBackend({ lecture: { ok: false, status: 500, json: async () => { throw new Error('vide') } } })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/signature-electronique'] })} />)
    expect((await screen.findByRole('alert')).textContent).toBe('La connexion à Yousign n’a pas pu être lue. Réessayez.')
  })

  it('motifs d’échec en clair, date au format français', () => {
    expect(motifEchec('CONFIGURATION_INCOMPLETE')).toBe('la clé ou l’adresse de l’API n’est pas renseignée sur le serveur.')
    expect(motifEchec('DELAI_DEPASSE')).toBe('Yousign n’a pas répondu à temps.')
    expect(motifEchec('API_INJOIGNABLE')).toBe('Yousign est injoignable.')
    expect(motifEchec('API_HTTP_500')).toBe('Yousign a répondu par une erreur (500).')
    expect(motifEchec(null)).toBe('raison inconnue.')
    expect(dateDuTest('2026-01-05T08:07:00Z')).toBe('05/01/2026 à 08:07')
    expect(resultatDuTest({ statut: 'REUSSI', date: '2026-01-05T08:07:00Z' })).toBe('05/01/2026 à 08:07 · réussi')
  })
})

// Paramètres : cartes « Signature électronique » et « Émargement » (maquette prototype-sessions, menu Paramètres)
describe('Paramètres : présentation des cartes', () => {
  const CSS = readFileSync(resolve(process.cwd(), 'src/parametres/carteYousign.css'), 'utf-8')
  const regle = (selecteur) => {
    const debut = CSS.indexOf(`\n${selecteur}{`)
    return debut < 0 ? '' : CSS.slice(CSS.indexOf('{', debut) + 1, CSS.indexOf('}', debut))
  }

  it('Yousign : phrase grise, une ligne par information, « Tester la connexion » en bas à gauche, aucune clé affichée', async () => {
    const { carte } = await afficher()
    expect(within(carte).getByText('Informations de connexion à Yousign. Rien n’est à saisir ici.').className).toBe('par-hint')
    expect([...carte.querySelectorAll('dt')].map((d) => d.textContent))
      .toEqual(['Connexion', 'Environnement', 'Clé API', 'Adresse de l’API', 'Dernier test'])
    expect(valeur(carte, 'Adresse de l’API').querySelector('code')).toBeTruthy()
    expect(valeur(carte, 'Clé API').textContent).toContain('Enregistrée sur le serveur, dans la variable YOUSIGN_API_KEY')
    expect(carte.textContent).not.toMatch(/sk_|api_key=|Bearer/i)
    expect(within(carte).getByRole('button', { name: 'Tester la connexion' }).parentElement.className).toBe('par-actions par-actions-gauche')
    expect(regle('.par-ysg dt,.par-ysg dd')).toContain('border-top:1px solid var(--line)')
    expect(regle('.par-ysg dt')).toContain('font-weight:600')
    expect(CSS).toMatch(/@media \(max-width:640px\)\{\s*\.par-ysg\{grid-template-columns:1fr\}/)
  })

  it('les trois cartes (E-mails, Signature électronique, Émargement) ont le même cadre', async () => {
    const { carte } = await afficher()
    expect(carte.className).toBe('card par-carte')
    // Une rubrique par carte (SCRUM-303) ; « E-mails » n'est affichée qu'au gestionnaire (SCRUM-206) : même classe
    for (const fichier of ['src/parametres/CarteEmails.jsx', 'src/emargement/CarteEmargement.jsx']) {
      expect(readFileSync(resolve(process.cwd(), fichier), 'utf-8')).toContain('<section className="card par-carte">')
    }
    expect(regle('.par-carte')).toContain('padding:16px')
  })
})

// SCRUM-303 : page Paramètres en tuiles (maquette SCRUM-303)
describe('Paramètres : accueil en tuiles et rubriques (SCRUM-303)', () => {
  function ouvrir(adresse, options) {
    const fetchMock = simulerBackend(options)
    const router = createMemoryRouter(routes, { initialEntries: [adresse] })
    render(<RouterProvider router={router} />)
    return { router, fetchMock }
  }
  const recherche = () => screen.getByRole('searchbox', { name: 'Rechercher un réglage' })
  const tuile = (nom) => screen.getByRole('link', { name: new RegExp(`^${nom}`) })
  const titresTuiles = () => [...document.querySelectorAll('.par-tuile-titre')].map((t) => t.textContent)

  it('/parametres : sous-titre, recherche et 4 groupes de tuiles', async () => {
    const { router } = ouvrir('/parametres', { role: 'GESTIONNAIRE' })
    await screen.findByRole('link', { name: /^E-mails/ })
    expect(router.state.location.pathname).toBe('/parametres')
    expect(screen.getByRole('heading', { level: 1, name: 'Paramètres' })).toBeTruthy()
    expect(screen.getByText('Les réglages de votre centre de formation.')).toBeTruthy()
    expect(recherche().getAttribute('placeholder')).toBe('Rechercher un réglage (ex. IBAN, retard, logo)…')
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent))
      .toEqual(['Organisme', 'Fonctionnement', 'Intégrations', 'Mon compte'])
    expect(within(screen.getByRole('region', { name: 'Organisme' })).getAllByRole('link').map((a) => a.getAttribute('href')))
      .toEqual(['/parametres/identite', '/parametres/contacts', '/parametres/facturation', '/parametres/conditions-de-vente'])
    expect(titresTuiles()).toEqual(['Identité du centre', 'Contacts et référents', 'Facturation', 'Conditions de vente',
      'E-mails', 'Émargement', 'Signature électronique', 'Mon profil'])
    const emargement = tuile('Émargement')
    expect(emargement.textContent).toBe('ÉmargementRetards, rappels, horaires par défautModifier →')
    expect(emargement.querySelector('.par-tuile-ic svg')).toBeTruthy()
    expect(tuile('Identité du centre').textContent).toContain('Raison sociale, SIRET, adresse, NDA, logo')
    expect(tuile('Mon profil').querySelector('.nav-badge').textContent).toBe('Bientôt')
    expect(screen.queryByRole('navigation', { name: 'Fil d’Ariane' })).toBeNull()
  })

  it('la recherche filtre pendant la frappe, sans majuscules ni accents ; groupes vides cachés ; aucun résultat', async () => {
    ouvrir('/parametres', { role: 'GESTIONNAIRE' })
    await screen.findByRole('link', { name: /^E-mails/ })
    fireEvent.change(recherche(), { target: { value: 'retard' } })
    expect(titresTuiles()).toEqual(['Émargement'])
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Fonctionnement'])
    fireEvent.change(recherche(), { target: { value: 'LOGO' } })
    expect(titresTuiles()).toEqual(['Identité du centre'])
    fireEvent.change(recherche(), { target: { value: 'Yousign' } })
    expect(titresTuiles()).toEqual(['Signature électronique'])
    fireEvent.change(recherche(), { target: { value: 'emarg' } })
    expect(titresTuiles()).toEqual(['Émargement'])
    fireEvent.change(recherche(), { target: { value: 'iban' } })
    expect(titresTuiles()).toEqual(['Facturation'])
    fireEvent.change(recherche(), { target: { value: 'zzz' } })
    expect(titresTuiles()).toEqual([])
    expect(screen.getByRole('status').textContent).toBe('Aucun réglage ne correspond à « zzz ».')
    expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([])
    fireEvent.change(recherche(), { target: { value: '' } })
    expect(titresTuiles()).toHaveLength(8)
  })

  it('un clic sur la tuile Émargement ouvre sa rubrique avec le fil d’Ariane ; « ← Paramètres » revient à l’accueil', async () => {
    const { router } = ouvrir('/parametres')
    fireEvent.click(await screen.findByRole('link', { name: /^Émargement/ }))
    const rubrique = await screen.findByRole('region', { name: 'Émargement' })
    expect(router.state.location.pathname).toBe('/parametres/emargement')
    const ariane = screen.getByRole('navigation', { name: 'Fil d’Ariane' })
    expect(ariane.textContent).toBe('← Paramètres›Émargement')
    expect(within(ariane).getByText('Émargement').getAttribute('aria-current')).toBe('page')
    expect(within(rubrique).getByRole('heading', { level: 2, name: 'Émargement' })).toBeTruthy()
    expect(within(rubrique).getByText(/^Ces réglages valent pour toutes les sessions\./)).toBeTruthy()
    expect(await within(rubrique).findByLabelText('Retard à partir de')).toBeTruthy()
    expect(screen.queryByRole('searchbox')).toBeNull()
    fireEvent.click(within(ariane).getByRole('link', { name: '← Paramètres' }))
    expect(await screen.findByRole('searchbox', { name: 'Rechercher un réglage' })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/parametres')
  })

  it('une rubrique inconnue revient à l’accueil', async () => {
    const { router } = ouvrir('/parametres/inconnu')
    expect(await screen.findByRole('searchbox', { name: 'Rechercher un réglage' })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/parametres')
  })

  it('un compte qui n’est pas gestionnaire ne voit pas les tuiles E-mails et Facturation (SCRUM-299)', async () => {
    const { fetchMock } = ouvrir('/parametres', { role: 'UTILISATEUR' })
    await screen.findByRole('link', { name: /^Émargement/ })
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/auth/moi'))).toBe(true))
    expect(screen.queryByRole('link', { name: /^E-mails/ })).toBeNull()
    expect(titresTuiles()).not.toContain('E-mails')
    expect(titresTuiles()).not.toContain('Facturation')
    fireEvent.change(recherche(), { target: { value: 'iban' } })
    expect(titresTuiles()).toEqual([])
  })

  it('un compte qui n’est pas gestionnaire qui ouvre /parametres/facturation revient à l’accueil', async () => {
    const { router } = ouvrir('/parametres/facturation', { role: 'UTILISATEUR' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/parametres'))
    expect(await screen.findByRole('searchbox', { name: 'Rechercher un réglage' })).toBeTruthy()
  })

  it('tuile Facturation (SCRUM-299) : « ● IBAN, BIC ou RCS à compléter » puis « ✓ Complet »', async () => {
    ouvrir('/parametres', { role: 'GESTIONNAIRE' })
    await waitFor(() => expect(tuile('Facturation').textContent).toContain('● IBAN, BIC ou RCS à compléter'))
    expect(tuile('Facturation').querySelector('.par-etat-alerte')).toBeTruthy()
    cleanup()
    ouvrir('/parametres', { role: 'GESTIONNAIRE', facturation: ok({ complet: true }) })
    await waitFor(() => expect(tuile('Facturation').textContent).toContain('✓ Complet'))
    expect(tuile('Facturation').querySelector('.par-etat-ok')).toBeTruthy()
    cleanup()
    ouvrir('/parametres', { role: 'GESTIONNAIRE', facturation: ok({}, 500) })
    await screen.findByRole('link', { name: /^Facturation/ })
    await waitFor(() => expect(tuile('Signature électronique').textContent).toContain('✓ Connecté'))
    expect(tuile('Facturation').textContent).toContain('Modifier →') // état inconnu
  })

  it('tuile Signature électronique : « ✓ Connecté » ou « ● Non connecté »', async () => {
    ouvrir('/parametres')
    await waitFor(() => expect(tuile('Signature électronique').textContent).toContain('✓ Connecté'))
    expect(tuile('Signature électronique').querySelector('.par-etat-ok')).toBeTruthy()
    cleanup()
    ouvrir('/parametres', { connexion: { ...CONNEXION, connecte: false } })
    await waitFor(() => expect(tuile('Signature électronique').textContent).toContain('● Non connecté'))
    expect(tuile('Signature électronique').querySelector('.par-etat-alerte')).toBeTruthy()
    cleanup()
    ouvrir('/parametres', { lecture: ok({ code: 'ERREUR' }, 500) })
    await waitFor(() => expect(tuile('Signature électronique').textContent).toContain('● Non connecté'))
  })

  it('rubriques à venir et Mon profil : titre, phrase et carte « Bientôt »', async () => {
    ouvrir('/parametres/identite')
    const rubrique = await screen.findByRole('region', { name: 'Identité du centre' })
    expect(within(rubrique).getByText('Ces informations apparaissent dans vos conventions, convocations, attestations et factures.')).toBeTruthy()
    expect(within(rubrique).getByRole('heading', { level: 3, name: 'Bientôt disponible' })).toBeTruthy()
    cleanup()
    ouvrir('/parametres/profil')
    const profil = await screen.findByRole('region', { name: 'Mon profil' })
    expect(within(profil).getByText('Vos informations personnelles de connexion.')).toBeTruthy()
    expect(within(profil).getByText(/La modification du profil et du mot de passe arrive dans une prochaine version\./)).toBeTruthy()
    expect(within(profil).getByText('Bientôt').className).toBe('nav-badge')
  })

  it('états prêts pour les prochaines US : à compléter, complet, Bientôt, Modifier', () => {
    const { container, rerender } = render(<EtatTuile etat={{ type: 'a-completer', nombre: 2 }} />)
    expect(container.textContent).toBe('● 2 informations à compléter')
    rerender(<EtatTuile etat={{ type: 'a-completer', nombre: 1 }} />)
    expect(container.textContent).toBe('● 1 information à compléter')
    rerender(<EtatTuile etat={{ type: 'ok', texte: 'Complet' }} />)
    expect(container.textContent).toBe('✓ Complet')
    rerender(<EtatTuile etat={{ type: 'bientot' }} />)
    expect(container.textContent).toBe('Bientôt')
    rerender(<EtatTuile etat={null} />)
    expect(container.textContent).toBe('Modifier →')
    expect(texteACompleter({ nombre: 3 })).toBe('3 informations à compléter')
  })

  it('tuiles : 4 par ligne, moins sur petit écran ; bordure verte au survol ; recherche assez large pour son texte d’exemple', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/parametres/parametres.css'), 'utf-8')
    expect(css).toContain('.par-tuiles{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr))')
    expect(css).toContain('@media (max-width:1100px){.par-tuiles{grid-template-columns:repeat(2,minmax(0,1fr))}}')
    expect(css).toContain('.par-tuile:hover{border-color:var(--vert);box-shadow:var(--sh-card-hover)}')
    expect(css).toMatch(/\.par-recherche\{display:block;width:440px/)
  })
})

