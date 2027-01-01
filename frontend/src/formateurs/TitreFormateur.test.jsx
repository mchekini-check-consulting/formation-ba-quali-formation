import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { OngletFormateurs, PanneauAjout } from '../sessions/OngletFormateurs'
import { ListePersonnes } from '../pages/NouvelleSession'
import FenetreTitreFormateur, { PastilleTitre } from './FenetreTitreFormateur'
import PanneauFormateur from './PanneauFormateur'
import { alerteTitres, MSG_TITRE, sansTitre, verifierFormateur } from './formateurs'

// SCRUM-298 « Renseigner le titre ou la qualité de chaque formateur » : champ de « Nouveau formateur » (RG2), fenêtre
// « Titre ou qualité du formateur » (RG4), repères « Titre à compléter » (RG3, RG5 à RG7). Backend simulé.
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const formateur = (id, prenom, nom, specialites = '') => ({
  id, prenom, nom, email: `${prenom.toLowerCase()}@exemple.fr`, entreprise: '', statut: '', nombre_sessions: 0, specialites,
})
const SARAH = formateur(1, 'Sarah', 'Dubois', 'Consultante en management')
const KARIM = formateur(2, 'Karim', 'Haddad')
const JULIEN = formateur(3, 'Julien', 'Lefèvre')
const TITRE = 'Formateur certifié Scrum Master'

// GET /formateurs/, PATCH /formateurs/<id>/ (refus si `refus`), GET /sessions/5/ et /sessions/5/formateurs/
function simulerBackend({ formateurs = [SARAH, KARIM], affectes = [SARAH, KARIM], refus = null } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    const patch = url.match(/\/formateurs\/(\d+)\/$/)
    if (patch && options.method === 'PATCH') {
      if (refus) return ok(refus, 400)
      const f = formateurs.find((x) => x.id === Number(patch[1]))
      return ok({ ...f, specialites: JSON.parse(options.body).specialites })
    }
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: affectes })
    if (url.endsWith('/formateurs/')) return ok(formateurs)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const patchs = (fetch) => fetch.mock.calls.filter(([, o]) => o?.method === 'PATCH').map(([url, o]) => [url.replace(/^.*\/formateurs/, '/formateurs'), JSON.parse(o.body)])

describe('Règles (RG1, RG2, RG7)', () => {
  it('titre obligatoire ; alerte au singulier et au pluriel', () => {
    const identite = { prenom: 'Léa', nom: 'Martin', email: 'lea@exemple.fr' }
    expect(verifierFormateur({ ...identite, specialites: '  ' })).toEqual({ specialites: MSG_TITRE })
    expect(verifierFormateur({ ...identite, specialites: TITRE })).toEqual({})
    expect([sansTitre(SARAH), sansTitre(KARIM), sansTitre({})]).toEqual([false, true, true])
    expect(alerteTitres([SARAH])).toBeNull()
    expect(alerteTitres([SARAH, KARIM])).toEqual({ gras: 'Le titre ou la qualité de Karim Haddad est vide',
      suite: ' : il manquera dans les documents envoyés (programme, convocation, contrat). Complétez-le avant les envois.' })
    expect(alerteTitres([KARIM, JULIEN])).toEqual({ gras: '2 formateurs n\'ont pas de titre ou de qualité',
      suite: ' : ils manqueront dans les documents envoyés (programme, convocation, contrat). Complétez-le avant les envois.' })
  })
})

describe('Fenêtre « Nouveau formateur » (RG2)', () => {
  it('CA1 : champ sous l’e-mail, vide : message et rien n’est envoyé ; rempli : envoyé sans les espaces', async () => {
    const fetch = vi.fn(async (url, o) => (o?.method === 'POST' ? ok({ ...KARIM, id: 9, specialites: TITRE }, 201) : ok({})))
    vi.stubGlobal('fetch', fetch)
    const onCree = vi.fn()
    render(<PanneauFormateur onFermer={() => {}} onCree={onCree} />)
    const champs = [...screen.getByRole('region', { name: 'Identité' }).querySelectorAll('input, textarea')].map((c) => c.id)
    expect(champs).toEqual(['frm-prenom', 'frm-nom', 'frm-email', 'frm-telephone', 'frm-specialites']) // SCRUM-295 : téléphone
    const titre = screen.getByRole('textbox', { name: /^Titre ou qualité/ })
    expect(titre.tagName).toBe('TEXTAREA')
    expect(titre.placeholder).toBe("Ex. : Consultant en management, 15 ans d'expérience ; titulaire d'un Master RH")
    expect(screen.getByText('Son métier, son expérience ou ses diplômes. Il apparaît dans les documents remis au stagiaire (programme, convocation, contrat).')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/^Prénom/), { target: { value: 'Karim' } })
    fireEvent.change(screen.getByLabelText(/^Nom/), { target: { value: 'Haddad' } })
    fireEvent.change(screen.getByLabelText(/^E-mail/), { target: { value: 'karim@exemple.fr' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(screen.getByText(MSG_TITRE)).toBeTruthy()
    expect(titre.getAttribute('aria-invalid')).toBe('true')
    expect(fetch.mock.calls.filter(([, o]) => o?.method === 'POST')).toEqual([])
    fireEvent.change(titre, { target: { value: `  ${TITRE}  ` } })
    expect(screen.queryByText(MSG_TITRE)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(onCree).toHaveBeenCalled())
    expect(JSON.parse(fetch.mock.calls.find(([, o]) => o?.method === 'POST')[1].body).specialites).toBe(TITRE)
  })

  it('erreur du serveur sur le titre : affichée sous le champ', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url, o) => (o?.method === 'POST' ? ok({ specialites: ['Assurez-vous que ce champ comporte au plus 255 caractères.'] }, 400) : ok({}))))
    render(<PanneauFormateur onFermer={() => {}} onCree={() => {}} />)
    for (const [label, valeur] of [['Prénom', 'Karim'], ['Nom', 'Haddad'], ['E-mail', 'karim@exemple.fr'], ['Titre ou qualité', TITRE]]) {
      fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value: valeur } })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect((await screen.findByText('Assurez-vous que ce champ comporte au plus 255 caractères.')).id).toBe('frm-specialites-err')
  })
})

describe('Fenêtre « Titre ou qualité du formateur » (RG4)', () => {
  it('vide : message ; enregistré : PATCH et formateur mis à jour rendu à l’appelant', async () => {
    const fetch = simulerBackend()
    const onEnregistre = vi.fn()
    render(<FenetreTitreFormateur formateur={KARIM} onFermer={() => {}} onEnregistre={onEnregistre} />)
    const fenetre = screen.getByRole('dialog', { name: 'Titre ou qualité du formateur' })
    expect(within(fenetre).getByText('Karim Haddad')).toBeTruthy()
    expect(within(fenetre).getByText('Il apparaît dans les documents remis au stagiaire (programme, convocation, contrat). Les documents déjà envoyés ne changent pas.')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(within(fenetre).getByText(MSG_TITRE)).toBeTruthy()
    expect(patchs(fetch)).toEqual([])
    fireEvent.change(within(fenetre).getByRole('textbox', { name: /^Titre ou qualité/ }), { target: { value: ` ${TITRE} ` } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(onEnregistre).toHaveBeenCalledWith({ ...KARIM, specialites: TITRE }))
    expect(patchs(fetch)).toEqual([['/formateurs/2/', { specialites: TITRE }]])
  })

  it('refus du serveur : message sous le champ ; « Annuler » ferme sans rien enregistrer', async () => {
    const fetch = simulerBackend({ refus: { specialites: [MSG_TITRE] } })
    const onFermer = vi.fn()
    const onEnregistre = vi.fn()
    render(<FenetreTitreFormateur formateur={KARIM} onFermer={onFermer} onEnregistre={onEnregistre} />)
    fireEvent.change(screen.getByRole('textbox', { name: /^Titre ou qualité/ }), { target: { value: TITRE } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText(MSG_TITRE)).toBeTruthy()
    expect(onEnregistre).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
    expect(onFermer).toHaveBeenCalled()
    expect(patchs(fetch)).toHaveLength(1)
  })
})

describe('Parties prenantes › Formateurs (RG3, RG5)', () => {
  it('CA3, CA4 : titre sous l’e-mail ; sans titre : pastille et « Compléter » ; après enregistrement, le titre remplace la pastille', async () => {
    simulerBackend()
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parties-prenantes'] })} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Formateurs/ }))
    const liste = await screen.findByRole('list', { name: 'Formateurs' })
    const ligne = (nom) => within(liste).getAllByRole('listitem').find((l) => l.textContent.includes(nom))
    expect(ligne('Sarah').querySelector('.frm-titre').textContent).toBe('Consultante en management')
    expect(within(ligne('Sarah')).queryByText('Titre à compléter')).toBeNull()
    expect(within(ligne('Karim')).getByText('Titre à compléter')).toBeTruthy()
    fireEvent.click(within(ligne('Karim')).getByRole('button', { name: 'Compléter le titre de Karim Haddad' }))
    const fenetre = screen.getByRole('dialog', { name: 'Titre ou qualité du formateur' })
    fireEvent.change(within(fenetre).getByRole('textbox', { name: /^Titre ou qualité/ }), { target: { value: TITRE } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(within(ligne('Karim')).queryByText('Titre à compléter')).toBeNull())
    expect(ligne('Karim').querySelector('.frm-titre').textContent).toBe(TITRE)
    expect(screen.queryByRole('dialog', { name: 'Titre ou qualité du formateur' })).toBeNull()
    expect(await screen.findByText('Titre enregistré')).toBeTruthy()
  })
})

describe('Session (RG6, RG7)', () => {
  const SESSION = { id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', nombre_jours: 3 }
  const alerte = () => document.querySelector('.of-alerte-titre')

  it('CA5 : alerte au singulier, « Compléter » par ligne ; une fois complété, l’alerte disparaît', async () => {
    simulerBackend({ formateurs: [SARAH, KARIM] })
    render(<OngletFormateurs session={SESSION} onModifie={() => {}} />)
    const liste = await screen.findByRole('list', { name: 'Formateurs de la session' })
    expect(alerte().textContent).toBe('Le titre ou la qualité de Karim Haddad est vide : il manquera dans les documents envoyés (programme, convocation, contrat). Complétez-le avant les envois.')
    expect(alerte().querySelector('b').textContent).toBe('Le titre ou la qualité de Karim Haddad est vide')
    const [sarah, karim] = within(liste).getAllByRole('listitem')
    expect(within(sarah).queryByText('Titre à compléter')).toBeNull()
    fireEvent.click(within(karim).getByRole('button', { name: 'Compléter le titre de Karim Haddad' }))
    fireEvent.change(screen.getByRole('textbox', { name: /^Titre ou qualité/ }), { target: { value: TITRE } })
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Titre ou qualité du formateur' })).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(alerte()).toBeNull())
    expect(within(karim).queryByText('Titre à compléter')).toBeNull()
  })

  it('alerte au pluriel ; session annulée : ni alerte ni « Compléter », la pastille reste', async () => {
    simulerBackend({ affectes: [KARIM, JULIEN] })
    const { unmount } = render(<OngletFormateurs session={SESSION} onModifie={() => {}} />)
    await screen.findByRole('list', { name: 'Formateurs de la session' })
    expect(alerte().querySelector('b').textContent).toBe('2 formateurs n\'ont pas de titre ou de qualité')
    unmount()
    render(<OngletFormateurs session={SESSION} onModifie={() => {}} lectureSeule />)
    await screen.findByRole('list', { name: 'Formateurs de la session' })
    expect(alerte()).toBeNull()
    expect(screen.getAllByText('Titre à compléter')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /^Compléter/ })).toBeNull()
  })

  it('RG6 : « Ajouter des formateurs » et étape 2 de « Nouvelle session » : pastille, et le formateur reste ajoutable', async () => {
    simulerBackend({ formateurs: [SARAH, KARIM, JULIEN] })
    const onAjouter = vi.fn(async () => {})
    render(<PanneauAjout titreSession="Excel avancé" sousTitre="Excel avancé" affectes={[SARAH]} onFermer={() => {}} onAjouter={onAjouter} />)
    const liste = await screen.findByRole('list', { name: 'Formateurs du centre' })
    expect(within(liste).getAllByText('Titre à compléter')).toHaveLength(2)
    fireEvent.click(within(liste).getAllByRole('checkbox')[0])
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter (1)' }))
    await waitFor(() => expect(onAjouter).toHaveBeenCalledWith([KARIM.id]))
    cleanup()
    render(<ListePersonnes titre="Formateurs" placeholder="Rechercher un formateur" personnes={[SARAH, KARIM]} choisis={[]}
                           onBasculer={() => {}} detail={(p) => p.email} marque={(p) => sansTitre(p) && <PastilleTitre />} />)
    const [sarah, karim] = within(screen.getByRole('list', { name: 'Formateurs' })).getAllByRole('listitem')
    expect([within(sarah).queryByText('Titre à compléter'), within(karim).queryByText('Titre à compléter')].map(Boolean)).toEqual([false, true])
  })
})
