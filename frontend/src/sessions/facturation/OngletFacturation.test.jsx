import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../../App'
import { OngletFacturation } from './OngletFacturation'
import { euros, initiales } from './serviceFacturationSession'

// SCRUM-287 « Onglet Facturation » : cartes et liste des factures de la session ; GET /sessions/5/facturation/ simulé
const FICHE = {
  id: 5, formation_intitule: 'Excel – Perfectionnement', date_debut: '2026-12-07', date_fin: '2026-12-09', modalite: 'PRESENTIEL',
  lieu: 'Lyon', lien_classe_virtuelle: '', duree_heures: 21, nombre_places: 8, formateurs: [], entreprises: [],
  nombre_apprenants: 6, nombre_formateurs: 0, nombre_entreprises: 0, nombre_jours: 3, statut: 'PREVUE', date_annulation: null,
}
const facture = (id, etat, extra = {}) => ({
  id, numero: `FAC-2026-000${id}`, type_client: 'ENTREPRISE', client_nom: 'Atelier Durand SARL', salaries: ['Léa Martin', 'Paul Durand'],
  montant_ht: '2000.00', montant_ttc: '2400.00', reste_ttc: '2400.00', etat, date_envoi: '2026-12-10',
  date_echeance: '2027-01-09', date_dernier_paiement: null, date_relance: null, ...extra,
})
const FACTURES = [
  facture(1, 'CREEE', { numero: null, client_nom: 'Brouillon SAS', date_envoi: null, date_echeance: null }),
  facture(2, 'ENVOYEE', { client_nom: 'Cap Conseil' }),
  facture(3, 'EN_RETARD', { client_nom: 'Retard SARL', date_echeance: '2026-12-01', date_relance: '2026-12-15' }),
  facture(4, 'PAYEE_PARTIE', { client_nom: 'Partiel SAS', reste_ttc: '1050.00' }),
  facture(5, 'PAYEE', { client_nom: 'Léa Martin', type_client: 'CPF', salaries: ['Léa Martin'], reste_ttc: '0.00',
    date_dernier_paiement: '2026-12-20' }),
]
const DONNEES = {
  affichage_montants: 'TTC', exonere_tva: false, session_annulee: false,
  a_facturer: { montant_ht: '1000.00', montant_ttc: '1200.00', nombre_apprenants: 1 },
  en_attente: { montant_ttc: '4650.00', montant_retard_ttc: '2400.00' },
  encaisse: { montant_ttc: '3750.00', pourcentage: 39 },
  factures: FACTURES,
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function simuler(donnees = DONNEES) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(FICHE)
    if (url.endsWith('/sessions/5/facturation/')) return donnees ? ok(donnees) : ok({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404)
    return ok([])
  }))
}

// Onglet seul, avec les actions simulées
async function afficher(donnees = DONNEES) {
  simuler(donnees)
  const actions = { onCreer: vi.fn(), onOuvrir: vi.fn(), onEncaisser: vi.fn(), onRelancer: vi.fn(), onAutresActions: vi.fn() }
  render(<OngletFacturation session={{ id: 5 }} {...actions} />)
  await screen.findByRole('heading', { level: 2, name: 'Facturation' })
  return actions
}
const carte = (nom) => screen.getByRole('button', { name: new RegExp(`^${nom}`) })
const clients = () => [...document.querySelectorAll('.fa-client b')].map((b) => b.textContent)
const ligne = (client) => screen.getByText(client, { selector: '.fa-client b' }).closest('tr')

describe('onglet « Facturation » (SCRUM-287)', () => {
  it('l’onglet apparaît après « Suivi des envois » dans la fiche session', async () => {
    simuler()
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
    const onglets = (await screen.findAllByRole('tab')).map((t) => t.textContent)
    expect(onglets.slice(-2)).toEqual(['Suivi des envois', 'Facturation'])
    fireEvent.click(screen.getByRole('tab', { name: 'Facturation' }))
    expect(await screen.findByRole('button', { name: /^À facturer/ })).toBeTruthy()
  })

  it('les 3 cartes : À facturer en TTC, en attente avec le retard, encaissé avec le pourcentage', async () => {
    await afficher()
    expect(carte('À facturer').textContent).toBe('À facturer TTC1 200,00 €1 apprenant')
    expect(carte('En attente de paiement').textContent).toBe('En attente de paiement TTC4 650,00 €dont 2 400,00 € en retard')
    expect(carte('En attente de paiement').querySelector('.fa-carte-retard')).toBeTruthy()
    expect(carte('Encaissé').textContent).toBe('Encaissé TTC3 750,00 €39 % du montant facturé')
    expect(screen.getByRole('columnheader', { name: 'Montant TTC' })).toBeTruthy()
  })

  it('affichage HT : À facturer et la colonne en HT ; sans retard ni facture : pas de « dont », « — »', async () => {
    await afficher({ ...DONNEES, affichage_montants: 'HT', a_facturer: { ...DONNEES.a_facturer, nombre_apprenants: 2 },
      en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null } })
    expect(carte('À facturer').textContent).toBe('À facturer HT1 000,00 €2 apprenants')
    expect(carte('En attente de paiement').textContent).toBe('En attente de paiement TTC0,00 €')
    expect(carte('Encaissé').textContent).toContain('—')
    expect(screen.getByRole('columnheader', { name: 'Montant HT' })).toBeTruthy()
    expect(within(ligne('Cap Conseil')).getByText('2 000,00 €')).toBeTruthy()
  })

  it('un clic sur une carte filtre la liste ; un second clic, ou « tout afficher », enlève le filtre', async () => {
    await afficher()
    expect(clients()).toEqual(['Brouillon SAS', 'Cap Conseil', 'Retard SARL', 'Partiel SAS', 'Léa Martin'])
    fireEvent.click(carte('En attente de paiement'))
    expect(carte('En attente de paiement').getAttribute('aria-pressed')).toBe('true')
    expect(clients()).toEqual(['Cap Conseil', 'Retard SARL', 'Partiel SAS'])
    expect(document.querySelector('.fa-filtre').textContent).toBe('En attente de paiement · tout afficher')
    fireEvent.click(carte('En attente de paiement'))
    expect(clients()).toHaveLength(5)
    expect(carte('En attente de paiement').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(carte('À facturer'))
    expect(clients()).toEqual(['Brouillon SAS'])
    fireEvent.click(carte('Encaissé'))
    expect(clients()).toEqual(['Léa Martin'])
    fireEvent.click(screen.getByRole('button', { name: 'tout afficher' }))
    expect(clients()).toHaveLength(5)
    expect(document.querySelector('.fa-filtre')).toBeNull()
  })

  it('statut, bouton et « ⋯ » de chaque état ; les boutons appellent leur action', async () => {
    const actions = await afficher()
    const resume = (client) => {
      const tr = ligne(client)
      return [tr.querySelector('.fa-montant').textContent, tr.querySelector('.fa-statut').textContent,
        tr.querySelector('.fa-action').textContent, Boolean(tr.querySelector('.fa-plus'))]
    }
    expect(resume('Brouillon SAS')).toEqual(['2 400,00 €', 'Crééepas encore envoyée', 'Créée', true])
    expect(resume('Cap Conseil')).toEqual(['2 400,00 €', 'Envoyéeéchéance 09/01/2027', '€ Encaisser', true])
    expect(resume('Retard SARL')).toEqual(['2 400,00 €', 'En retardéchue le 01/12/2026 · relancée le 15/12/2026', '🔔 Relancer', true])
    expect(resume('Partiel SAS')).toEqual(['1 050,00 €', 'Payée en partiereste 1 050,00 €', '€ Encaisser', true])
    expect(resume('Léa Martin')).toEqual(['2 400,00 €', 'Payéele 20/12/2026', '✓ Payée', false])
    expect(within(ligne('Cap Conseil')).getByText('Léa Martin, Paul Durand')).toBeTruthy()
    expect(within(ligne('Léa Martin')).getByText('Particulier · CPF')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Encaisser la facture de Cap Conseil' }))
    expect(actions.onEncaisser).toHaveBeenCalledWith(FACTURES[1])
    fireEvent.click(screen.getByRole('button', { name: 'Relancer la facture de Retard SARL' }))
    expect(actions.onRelancer).toHaveBeenCalledWith(FACTURES[2])
    fireEvent.click(screen.getByRole('button', { name: 'Créée : ouvrir la facture de Brouillon SAS' }))
    fireEvent.click(screen.getByRole('button', { name: 'Payée : ouvrir la facture de Léa Martin' }))
    expect(actions.onOuvrir).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour la facture de Cap Conseil' }))
    expect(actions.onAutresActions).toHaveBeenCalledWith(FACTURES[1])
    fireEvent.click(screen.getByRole('button', { name: /Créer une facture/ }))
    expect(actions.onCreer).toHaveBeenCalled()
  })

  it('aucune facture : message ; types de particulier sous le nom', async () => {
    await afficher({ ...DONNEES, factures: [] })
    expect(screen.getByText('Aucune facture pour le moment · cliquez sur « Créer une facture »')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    cleanup()
    await afficher({ ...DONNEES, factures: [facture(7, 'ENVOYEE', { type_client: 'PARTICULIER', client_nom: 'Paul Roy' }),
      facture(8, 'ENVOYEE', { type_client: 'FRANCE_TRAVAIL', client_nom: 'Zoé Lin' })] })
    expect(within(ligne('Paul Roy')).getByText('Particulier')).toBeTruthy()
    expect(within(ligne('Zoé Lin')).getByText('Particulier · France Travail')).toBeTruthy()
  })

  it('« Créer une facture » caché pour une session annulée et quand il ne reste personne à facturer', async () => {
    await afficher()
    expect(screen.getByRole('button', { name: /Créer une facture/ })).toBeTruthy()
    cleanup()
    await afficher({ ...DONNEES, session_annulee: true })
    expect(screen.queryByRole('button', { name: /Créer une facture/ })).toBeNull()
    cleanup()
    await afficher({ ...DONNEES, a_facturer: { montant_ht: '0.00', montant_ttc: '0.00', nombre_apprenants: 0 } })
    expect(screen.queryByRole('button', { name: /Créer une facture/ })).toBeNull()
    expect(carte('À facturer').textContent).toBe('À facturer TTC0,00 €')
  })

  it('les boutons sans action branchée ne font rien ; erreur de lecture affichée', async () => {
    simuler()
    render(<OngletFacturation session={{ id: 5 }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Encaisser la facture de Cap Conseil' }))
    fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour la facture de Cap Conseil' }))
    fireEvent.click(screen.getByRole('button', { name: /Créer une facture/ }))
    cleanup()
    simuler(null)
    render(<OngletFacturation session={{ id: 5 }} />)
    expect(await screen.findByText(/Session introuvable/)).toBeTruthy()
  })

  it('montants en euros français ; initiales du client', () => {
    expect(euros('1050')).toBe('1 050,00 €')
    expect(euros('1234567.5')).toBe('1 234 567,50 €')
    expect(euros(null)).toBe('0,00 €')
    expect(initiales('Atelier Durand SARL')).toBe('AD')
    expect(initiales('léa')).toBe('L')
  })
})
