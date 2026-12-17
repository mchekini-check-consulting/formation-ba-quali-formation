import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { casesMois, choisirJour, dansPeriode, jourLong, libellePeriode, moisDe, moisVoisin, titreMois } from './calendrierPeriode'
import { aujourdhuiParis } from './listeSessions'
import { CRITERES_VIDES, filtreActif, nombreFiltres, periodeInvalide } from './regleRecherche'
import { normaliser } from './regles'
import { dateFr, rechercherSessions } from './serviceApi'

// SCRUM-196 « Rechercher et filtrer les sessions » : GET /sessions/?recherche=&formation=&formateur=&modalite= simulé
// (même filtrage que le backend). Dates choisies pour ne pas dépendre du jour : passées (2020), à venir (2099), en cours.
const LEFEVRE = { id: 1, prenom: 'Hélène', nom: 'Lefèvre' }
const HADDAD = { id: 2, prenom: 'Nadia', nom: 'Haddad' }
const ligne = (id, formation, intitule, debut, fin, modalite, lieu, formateurs) => ({
  id, formation, formation_intitule: intitule, date_debut: debut, date_fin: fin, modalite, lieu, lien_classe_virtuelle: '',
  nombre_places: 8, nombre_apprenants: 2, formateurs_noms: formateurs, formateurs: formateurs.map((f) => f.id),
})
const SESSIONS = [
  ligne(1, 1, 'Excel avancé', '2099-01-10', '2099-01-11', 'PRESENTIEL', 'Lyon', [LEFEVRE]),
  ligne(2, 1, 'Excel avancé', '2099-02-10', '2099-02-11', 'DISTANCIEL', '', [HADDAD]),
  ligne(3, 2, 'Anglais professionnel', '2020-01-10', '2099-12-31', 'DISTANCIEL', '', [LEFEVRE, HADDAD]),
  ligne(4, 2, 'Anglais professionnel', '2020-03-01', '2020-03-02', 'MIXTE', 'Saint-Étienne', [LEFEVRE]),
]
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

function filtrer(url) {
  const p = new URL(url, 'http://test').searchParams
  const texte = normaliser(p.get('recherche') || '')
  return SESSIONS.filter((s) => (!p.get('formation') || String(s.formation) === p.get('formation'))
    && (!p.get('formateur') || s.formateurs.map(String).includes(p.get('formateur')))
    && (!p.get('modalite') || s.modalite === p.get('modalite'))
    && (!p.get('du') || s.date_fin >= p.get('du')) && (!p.get('au') || s.date_debut <= p.get('au'))
    && (!texte || [s.formation_intitule, s.lieu, ...s.formateurs_noms.map((f) => `${f.prenom} ${f.nom}`)].some((t) => normaliser(t).includes(texte))))
}

function afficher() {
  const fetchMock = vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/brouillons/')) return ok([]) // SCRUM-294
    if (url.includes('/sessions/')) return ok(filtrer(url))
    if (url.endsWith('/formations/')) return ok([{ id: 1, intitule: 'Excel avancé', duree_heures: '14.00', modalite: 'PRESENTIEL' },
      { id: 2, intitule: 'Anglais professionnel', duree_heures: null, modalite: 'MIXTE' }])
    if (url.endsWith('/formateurs/')) return ok([HADDAD, LEFEVRE])
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions'] })} />)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const onglets = () => screen.getAllByRole('tab').map((t) => t.textContent)
const lignes = () => screen.queryAllByRole('link').filter((l) => l.className === 'sp-formation').map((l) => l.getAttribute('href'))
const ouvrirFiltres = () => {
  const bouton = screen.getByRole('button', { name: /^Filtrer(?! par)/ })
  if (bouton.getAttribute('aria-expanded') !== 'true') fireEvent.click(bouton)
}
const choisir = async (nom, valeur) => {
  ouvrirFiltres()
  const liste = screen.getByRole('combobox', { name: `Filtrer par ${nom}` })
  await waitFor(() => expect(liste.options.length).toBeGreaterThan(1)) // formations, formateurs chargés
  fireEvent.change(liste, { target: { value: valeur } })
}
const rechercher = (texte) => fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher une session' }), { target: { value: texte } })
const attendreLignes = (hrefs) => waitFor(() => expect(lignes()).toEqual(hrefs))

describe('Rechercher et filtrer les sessions (SCRUM-196)', () => {
  it('barre d’outils : recherche, listes commençant par « Toutes » / « Tous », pas de « Effacer les filtres » au départ', async () => {
    afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    expect(onglets()).toEqual(['Toutes3', 'En cours1', 'À venir2', 'Passées1', 'Brouillons0'])
    // Listes masquées tant qu'on n'a pas cliqué sur « Filtrer »
    expect(screen.queryByRole('combobox', { name: 'Filtrer par formation' })).toBeNull()
    ouvrirFiltres()
    expect(screen.getByRole('button', { name: /^Filtrer(?! par)/ }).getAttribute('aria-expanded')).toBe('true')
    const formation = screen.getByRole('combobox', { name: 'Filtrer par formation' })
    await waitFor(() => expect([...formation.options].map((o) => o.label)).toEqual(['Toutes', 'Excel avancé', 'Anglais professionnel']))
    expect([...screen.getByRole('combobox', { name: 'Filtrer par formateur' }).options].map((o) => o.label))
      .toEqual(['Tous', 'Nadia Haddad', 'Hélène Lefèvre'])
    expect([...screen.getByRole('combobox', { name: 'Filtrer par modalité' }).options].map((o) => o.label))
      .toEqual(['Toutes', 'Présentiel', 'Distanciel', 'Mixte'])
    expect(screen.queryByRole('button', { name: 'Effacer les filtres' })).toBeNull()
  })

  it('CA1 : le nom d’un formateur sans accent ne garde que ses sessions, dans tous les onglets', async () => {
    afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    rechercher('lefevre')
    await attendreLignes(['/sessions/3', '/sessions/1'])
    expect(onglets()).toEqual(['Toutes2', 'En cours1', 'À venir1', 'Passées1', 'Brouillons0'])
    fireEvent.click(screen.getByRole('tab', { name: /^Passées/ }))
    expect(lignes()).toEqual(['/sessions/4'])
  })

  it('recherche sur l’intitulé et le lieu, sans accents ni casse', async () => {
    const fetchMock = afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    rechercher('EXCEL AVANCE')
    await attendreLignes(['/sessions/1', '/sessions/2'])
    rechercher('saint-etienne')
    await waitFor(() => expect(onglets()).toEqual(['Toutes0', 'En cours0', 'À venir0', 'Passées1', 'Brouillons0']))
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/sessions/?recherche=saint-etienne'))).toBe(true)
  })

  it('CA2 : modalité « Distanciel » + une formation : seules les sessions qui respectent les deux', async () => {
    afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    await choisir('modalité', 'DISTANCIEL')
    await attendreLignes(['/sessions/3', '/sessions/2'])
    await choisir('formation', '1')
    await attendreLignes(['/sessions/2'])
  })

  it('CA3 : formateur puis « À venir » : ses sessions à venir, nombres des onglets filtrés', async () => {
    afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    await choisir('formateur', '2')
    await waitFor(() => expect(onglets()).toEqual(['Toutes2', 'En cours1', 'À venir1', 'Passées0', 'Brouillons0']))
    fireEvent.click(screen.getByRole('tab', { name: /^À venir/ }))
    expect(lignes()).toEqual(['/sessions/2'])
  })

  it('CA4 + CA5 : aucun résultat puis « Effacer les filtres » : tout réapparaît et le bouton disparaît', async () => {
    afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    fireEvent.click(screen.getByRole('tab', { name: /^À venir/ }))
    await choisir('formateur', '1')
    rechercher('introuvable')
    expect(await screen.findByText('Aucune session ne correspond')).toBeTruthy()
    const boutons = screen.getAllByRole('button', { name: 'Effacer les filtres' })
    expect(boutons).toHaveLength(2) // barre d'outils et message
    fireEvent.click(boutons[1])
    await attendreLignes(['/sessions/1', '/sessions/2'])
    expect(screen.getByRole('searchbox', { name: 'Rechercher une session' }).value).toBe('')
    expect(screen.getByRole('combobox', { name: 'Filtrer par formateur' }).value).toBe('')
    expect(screen.queryByRole('button', { name: 'Effacer les filtres' })).toBeNull()
    expect(screen.getByRole('tab', { name: /^À venir/ }).getAttribute('aria-selected')).toBe('true')
  })

  it('« Filtrer » referme les listes sans perdre les filtres, et indique le nombre de filtres appliqués', async () => {
    afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    await choisir('modalité', 'DISTANCIEL')
    await choisir('formation', '1')
    fireEvent.click(screen.getByRole('button', { name: /^Filtrer(?! par)/ }))
    expect(screen.queryByRole('combobox', { name: 'Filtrer par formation' })).toBeNull()
    expect(screen.getByLabelText('2 filtres appliqués').textContent).toBe('2')
    await attendreLignes(['/sessions/2'])
  })

  it('« Période » : calendrier, 1er clic = début, 2e clic = fin ; la période s’applique et se cumule avec les filtres', async () => {
    const fetchMock = afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    ouvrirFiltres()
    const bouton = screen.getByRole('button', { name: 'Filtrer par période : Toutes' })
    fireEvent.click(bouton)
    const calendrier = screen.getByRole('dialog', { name: 'Choisir la période' })
    const mois = aujourdhuiParis().slice(0, 8) // "AAAA-MM-" : le calendrier s'ouvre sur le mois en cours
    expect(within(calendrier).getByText(titreMois(moisDe(aujourdhuiParis())))).toBeTruthy()
    fireEvent.click(within(calendrier).getByRole('button', { name: jourLong(`${mois}10`) }))
    expect(within(calendrier).getByText(`Début : ${jourLong(`${mois}10`)}. Choisissez la fin.`)).toBeTruthy()
    fireEvent.click(within(calendrier).getByRole('button', { name: jourLong(`${mois}20`) }))
    expect(screen.queryByRole('dialog', { name: 'Choisir la période' })).toBeNull()
    await attendreLignes(['/sessions/3']) // seule la session en cours (2020 -> 2099) a un jour ce mois-ci
    expect(onglets()).toEqual(['Toutes1', 'En cours1', 'À venir0', 'Passées0', 'Brouillons0'])
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith(`/sessions/?du=${mois}10&au=${mois}20`))).toBe(true)
    expect(screen.getByRole('button', { name: `Filtrer par période : Du 10/${mois.slice(5, 7)}/${mois.slice(0, 4)} au 20/${mois.slice(5, 7)}/${mois.slice(0, 4)}` })).toBeTruthy()
    await choisir('modalité', 'MIXTE')
    expect(await screen.findByText('Aucune session ne correspond')).toBeTruthy()
    expect(screen.getByLabelText('2 filtres appliqués')).toBeTruthy()
  })

  it('« Période » : mois suivant et précédent, « Appliquer » un début seul, « Effacer », Échap', async () => {
    const fetchMock = afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    ouvrirFiltres()
    fireEvent.click(screen.getByRole('button', { name: /^Filtrer par période/ }))
    let calendrier = screen.getByRole('dialog', { name: 'Choisir la période' })
    const courant = moisDe(aujourdhuiParis())
    fireEvent.click(within(calendrier).getByRole('button', { name: 'Mois suivant' }))
    fireEvent.click(within(calendrier).getByRole('button', { name: 'Mois suivant' }))
    fireEvent.click(within(calendrier).getByRole('button', { name: 'Mois précédent' }))
    const suivant = moisVoisin(courant, 1)
    expect(within(calendrier).getByText(titreMois(suivant))).toBeTruthy()
    const premier = casesMois(suivant).find(Boolean)
    expect(within(calendrier).getByRole('button', { name: 'Appliquer' }).disabled).toBe(true)
    fireEvent.click(within(calendrier).getByRole('button', { name: jourLong(premier) }))
    fireEvent.click(within(calendrier).getByRole('button', { name: 'Appliquer' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u.endsWith(`/sessions/?du=${premier}`))).toBe(true))
    expect(screen.getByRole('button', { name: `Filtrer par période : À partir du ${dateFr(premier)}` })).toBeTruthy()
    // Échap ferme sans rien changer ; « Effacer » retire la période
    fireEvent.click(screen.getByRole('button', { name: /^Filtrer par période/ }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Choisir la période' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Filtrer par période/ }))
    calendrier = screen.getByRole('dialog', { name: 'Choisir la période' })
    expect(within(calendrier).getByText(titreMois(suivant))).toBeTruthy() // rouvert sur le mois du début
    fireEvent.click(within(calendrier).getByRole('button', { name: 'Effacer' }))
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    expect(screen.getByRole('button', { name: 'Filtrer par période : Toutes' })).toBeTruthy()
  })

  it('« Période » : un clic à côté du calendrier le ferme', async () => {
    afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    ouvrirFiltres()
    fireEvent.click(screen.getByRole('button', { name: /^Filtrer par période/ }))
    fireEvent.mouseDown(screen.getByRole('searchbox', { name: 'Rechercher une session' }))
    expect(screen.queryByRole('dialog', { name: 'Choisir la période' })).toBeNull()
  })

  it('« Effacer les filtres » de la barre d’outils remet aussi tout à vide', async () => {
    afficher()
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    await choisir('modalité', 'MIXTE')
    await waitFor(() => expect(screen.getByText('Aucune session ne correspond')).toBeTruthy())
    fireEvent.click(screen.getAllByRole('button', { name: 'Effacer les filtres' })[0])
    await attendreLignes(['/sessions/3', '/sessions/1', '/sessions/2'])
    expect(screen.getByRole('combobox', { name: 'Filtrer par modalité' }).value).toBe('')
  })
})

describe('Critères de recherche des sessions (SCRUM-196)', () => {
  it('filtre actif dès qu’un critère est renseigné (espaces ignorés)', () => {
    expect(filtreActif(CRITERES_VIDES)).toBe(false)
    expect(filtreActif({ ...CRITERES_VIDES, recherche: '  ' })).toBe(false)
    expect(filtreActif({ ...CRITERES_VIDES, modalite: 'MIXTE' })).toBe(true)
    expect(filtreActif({ ...CRITERES_VIDES, au: '2026-12-31' })).toBe(true)
  })
  it('période : compte pour un filtre ; invalide seulement si « au » est avant « du »', () => {
    expect(nombreFiltres({ ...CRITERES_VIDES, recherche: 'x', du: '2026-12-01', au: '2026-12-31', modalite: 'MIXTE' })).toBe(2)
    expect(periodeInvalide({ ...CRITERES_VIDES, du: '2026-12-02', au: '2026-12-01' })).toBe(true)
    expect(periodeInvalide({ ...CRITERES_VIDES, du: '2026-12-01', au: '2026-12-01' })).toBe(false)
    expect(periodeInvalide({ ...CRITERES_VIDES, au: '2026-12-01' })).toBe(false)
  })
  it('n’envoie que les critères renseignés', async () => {
    const fetchMock = vi.fn(async () => ok([]))
    vi.stubGlobal('fetch', fetchMock)
    await rechercherSessions()
    await rechercherSessions({ recherche: ' Hélène ', formation: '', formateur: '2', modalite: 'DISTANCIEL' })
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/sessions\/$/)
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/sessions\/\?recherche=H%C3%A9l%C3%A8ne&formateur=2&modalite=DISTANCIEL$/)
  })
})

describe('Calendrier du filtre « Période » (SCRUM-196)', () => {
  it('mois commençant un lundi, mois voisins sur deux années', () => {
    const decembre = casesMois({ annee: 2026, mois: 11 }) // 1er décembre 2026 : un mardi
    expect(decembre.slice(0, 2)).toEqual([null, '2026-12-01'])
    expect(decembre.filter(Boolean)).toHaveLength(31)
    expect(casesMois({ annee: 2027, mois: 1 }).filter(Boolean)).toHaveLength(28)
    expect(moisVoisin({ annee: 2026, mois: 11 }, 1)).toEqual({ annee: 2027, mois: 0 })
    expect(moisVoisin({ annee: 2027, mois: 0 }, -1)).toEqual({ annee: 2026, mois: 11 })
    expect(titreMois({ annee: 2026, mois: 11 })).toBe('Décembre 2026')
    expect(jourLong('2026-12-03')).toBe('3 décembre 2026')
  })
  it('choix des jours : début, fin, nouveau début si le jour est avant ou si la période est complète', () => {
    expect(choisirJour({ du: '', au: '' }, '2026-12-10')).toEqual({ du: '2026-12-10', au: '' })
    expect(choisirJour({ du: '2026-12-10', au: '' }, '2026-12-20')).toEqual({ du: '2026-12-10', au: '2026-12-20' })
    expect(choisirJour({ du: '2026-12-10', au: '' }, '2026-12-10')).toEqual({ du: '2026-12-10', au: '2026-12-10' })
    expect(choisirJour({ du: '2026-12-10', au: '' }, '2026-12-05')).toEqual({ du: '2026-12-05', au: '' })
    expect(choisirJour({ du: '2026-12-10', au: '2026-12-20' }, '2026-12-15')).toEqual({ du: '2026-12-15', au: '' })
    expect(dansPeriode('2026-12-15', { du: '2026-12-10', au: '2026-12-20' })).toBe(true)
    expect(dansPeriode('2026-12-10', { du: '2026-12-10', au: '' })).toBe(true)
    expect(dansPeriode('2026-12-11', { du: '2026-12-10', au: '' })).toBe(false)
  })
  it('texte du bouton', () => {
    expect(libellePeriode({ du: '', au: '' })).toBe('Toutes')
    expect(libellePeriode({ du: '2026-12-01', au: '2026-12-31' })).toBe('Du 01/12/2026 au 31/12/2026')
    expect(libellePeriode({ du: '2026-12-01', au: '2026-12-01' })).toBe('Le 01/12/2026')
    expect(libellePeriode({ du: '2026-12-01', au: '' })).toBe('À partir du 01/12/2026')
    expect(libellePeriode({ du: '', au: '2026-12-31' })).toBe('Jusqu’au 31/12/2026')
  })
})
