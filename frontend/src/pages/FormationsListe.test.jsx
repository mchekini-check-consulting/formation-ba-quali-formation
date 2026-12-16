import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { routes } from '../App'
import { life } from '../formations/catalogue'
import * as service from '../formations/service'
import { artAccent, THEME_LIBELLE, themeDe } from '../formations/themes'

beforeEach(() => service.chargerExemples())
afterEach(cleanup)

async function afficherListe(state) {
  const router = createMemoryRouter(routes, { initialEntries: [{ pathname: '/formations', state }] })
  const vue = render(<RouterProvider router={router} />)
  await screen.findByRole('toolbar', { name: 'Filtrer par statut' })
  return { router, ...vue }
}
const titres = (container) => Array.from(container.querySelectorAll('.fc-t')).map((b) => b.textContent)
const carte = (titre) => screen.getByRole('button', { name: titre }).closest('article')
const filtre = (nom) => within(screen.getByRole('toolbar')).getByRole('button', { name: new RegExp(`^${nom}`) })

describe('Liste des formations', () => {
  it('SCRUM-283 : filtre de départ passé par la navigation (« Compléter » du tableau de bord : Incomplètes) ; inconnu : Toutes', async () => {
    const { container } = await afficherListe({ filtre: 'incomplete' })
    expect(filtre('Incomplètes').getAttribute('aria-pressed')).toBe('true')
    expect(titres(container).length).toBeGreaterThan(0)
    const attendues = (await service.listerFormations()).filter((f) => life(f) === 'incomplete').map((f) => f.title)
    expect(titres(container).sort()).toEqual(attendues.sort())
    cleanup()
    await afficherListe({ filtre: 'nimporte' })
    expect(filtre('Toutes').getAttribute('aria-pressed')).toBe('true')
  })

  it('trie de la plus récente à la plus ancienne (RG29, RG30)', async () => {
    const { container } = await afficherListe()
    const t = titres(container)
    expect(t[0]).toBe('Business Analyst — les fondamentaux en contexte agile')
    expect(t).toHaveLength(9)
    expect(t[8]).toBe('Bureautique — initiation')
  })

  it('affiche les compteurs des filtres et filtre par statut, sans filtre « Publiées » (RG30, SCRUM-21)', async () => {
    const { container } = await afficherListe()
    expect(filtre('Toutes').textContent).toBe('Toutes9')
    expect(filtre('Brouillons').textContent).toBe('Brouillons2')
    expect(filtre('Validées').textContent).toBe('Validées5')
    expect(within(screen.getByRole('toolbar')).getAllByRole('button').map((b) => b.textContent.replace(/\d+$/, '')))
      .toEqual(['Toutes', 'Brouillons', 'Incomplètes', 'Validées', 'Archivées'])
    fireEvent.click(filtre('Brouillons'))
    expect(titres(container).sort()).toEqual(['Anglais professionnel', 'Sauveteur secouriste du travail (SST)'])
  })

  it('cherche par intitulé (RG30)', async () => {
    const { container } = await afficherListe()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher une formation' }), { target: { value: 'manag' } })
    expect(titres(container)).toHaveLength(2)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher une formation' }), { target: { value: 'zzz' } })
    expect(screen.getByText('Aucune formation ne correspond à cette recherche.')).toBeTruthy()
  })

  it('bouton principal : « Compléter la formation » pour un brouillon, « Voir la formation » sinon (SCRUM-21)', async () => {
    const { router } = await afficherListe()
    for (const t of ['Sauveteur secouriste du travail (SST)', 'Anglais professionnel']) {
      expect(within(carte(t)).getByRole('button', { name: /Compléter la formation/ })).toBeTruthy()
      expect(within(carte(t)).queryByRole('button', { name: /Voir la formation/ })).toBeNull()
    }
    // Validées et incomplètes
    for (const t of ['Excel avancé', 'Prise de parole en public', "Management d'équipe — niveau 2", 'Gestion de projet agile']) {
      expect(within(carte(t)).getByRole('button', { name: /Voir la formation/ })).toBeTruthy()
    }
    expect(screen.queryByRole('button', { name: /Continuer la saisie|Ouvrir et valider|Compléter les informations/ })).toBeNull()
    fireEvent.click(within(carte("Management d'équipe — niveau 2")).getByRole('button', { name: /Voir la formation/ }))
    expect(router.state.location.pathname).toBe('/formations/1')
  })

  it('un brouillon s’ouvre dans le formulaire, jamais dans la fiche (SCRUM-22)', async () => {
    const { router } = await afficherListe()
    fireEvent.click(within(carte('Anglais professionnel')).getByRole('button', { name: /Compléter la formation/ }))
    expect(router.state.location.pathname).toBe('/formations/6/modifier')
    await router.navigate('/formations')
    await screen.findByRole('toolbar', { name: 'Filtrer par statut' })
    fireEvent.click(screen.getByRole('button', { name: 'Anglais professionnel' }))
    expect(router.state.location.pathname).toBe('/formations/6/modifier')
  })

  it('affiche « Programme non créé » seulement sans programme et ouvre sa création (RG32)', async () => {
    const { router } = await afficherListe()
    expect(within(carte('Excel avancé')).queryByText('Programme non créé')).toBeNull()
    fireEvent.click(within(carte('Sauveteur secouriste du travail (SST)')).getByRole('button', { name: /Programme non créé/ }))
    expect(router.state.location.pathname).toBe('/formations/4/modifier')
    expect(router.state.location.search).toContain('bloc=programme')
  })

  it('les cartes n’affichent plus « Publiée » ni « À publier » (SCRUM-21)', async () => {
    const { container } = await afficherListe()
    expect(within(container.querySelector('.fgrid')).queryByText(/^(Publiée|À publier)$/)).toBeNull()
    expect(within(carte('Excel avancé')).getByText('Durée')).toBeTruthy()
    expect(within(carte('Excel avancé')).getByText('Prix')).toBeTruthy()
  })

  it('à côté du prix, le bouton « Sessions » donne le total et déroule la liste des sessions', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-08T12:00:00Z'))
    onTestFinished(() => vi.useRealTimers())
    // Sessions aux dates fixes (indépendantes du fuseau horaire), dans le désordre : 1 passée, 1 en cours, 2 à venir
    for (const s of [['2027-03-14', '2027-03-14', 'Teams', ''], ['2026-10-01', '2026-10-02', 'Lyon', '10'],
      ['2027-01-11', '2027-01-12', 'Lyon', '12'], ['2026-11-07', '2026-11-09', 'Paris', '8']]) {
      await service.ajouterSession(2, { debut: s[0], fin: s[1], lieu: s[2], places: s[3] })
    }
    await afficherListe()
    const libelles = (c) => Array.from(c.querySelectorAll('dt')).map((x) => x.textContent)
    expect(libelles(carte('Excel avancé'))).toEqual(['Durée', 'Prix', 'Sessions'])
    // Aucune session : « 0 », rien à dérouler (le mot « Sessions » n'est écrit qu'une fois, dans le titre)
    const aucune = within(carte('Anglais professionnel')).getByRole('button', { name: '0 session pour Anglais professionnel' })
    expect(aucune.textContent).toBe('0')
    expect(aucune.disabled).toBe(true)
    // Le total ne compte que les sessions en cours et à venir
    const c = carte('Excel avancé')
    const bouton = within(c).getByRole('button', { name: '3 sessions pour Excel avancé' })
    expect(bouton.textContent).toBe('3')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(bouton)
    // Une pop-up avec un tableau : seulement les sessions en cours et à venir, dans l'ordre des dates
    const dialogue = screen.getByRole('dialog', { name: 'Sessions en cours et à venir' })
    expect(within(dialogue).getByText('« Excel avancé » · 3 sessions')).toBeTruthy()
    const lignes = within(dialogue).getAllByRole('row').slice(1).map((tr) => Array.from(tr.cells).map((td) => td.textContent))
    expect(lignes).toEqual([
      ['En cours', 'du 07/11/2026au 09/11/2026', '3 jours', 'Paris', '8'],
      ['À venir', 'du 11/01/2027au 12/01/2027', '2 jours', 'Lyon', '12'],
      ['À venir', '14/03/2027', '1 jour', 'Teams', '—'],
    ])
    expect(within(dialogue).queryByText(/01\/10\/2026/)).toBeNull()
    // « Fermer » referme la pop-up
    fireEvent.click(within(dialogue).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('menu « ··· » : Modifier, Archiver et Supprimer ; Modifier ouvre le formulaire (SCRUM-21, SCRUM-23)', async () => {
    const { router } = await afficherListe()
    const c = carte('Prise de parole en public')
    fireEvent.click(within(c).getByRole('button', { name: /Plus d’actions/ }))
    const items = within(c).getAllByRole('menuitem')
    expect(items.map((b) => b.textContent)).toEqual(['Modifier', 'Archiver', 'Supprimer'])
    expect(items.some((b) => b.disabled)).toBe(false)
    expect(within(c).queryByRole('menuitem', { name: /Publier|Retirer|session/ })).toBeNull()
    fireEvent.click(items[0])
    expect(router.state.location.pathname).toBe('/formations/5/modifier')
  })
})

// SCRUM-23 : archiver, restaurer, supprimer
const menu = (titre, action) => {
  const c = carte(titre)
  fireEvent.click(within(c).getByRole('button', { name: /Plus d’actions/ }))
  fireEvent.click(within(c).getByRole('menuitem', { name: action }))
}

describe('Archiver, restaurer, supprimer (SCRUM-23)', () => {
  it('archiver : confirmation, puis la formation quitte « Toutes » pour « Archivées »', async () => {
    const { container } = await afficherListe()
    menu('Excel avancé', 'Archiver')
    fireEvent.click(await screen.findByRole('button', { name: 'Archiver' }))
    await waitFor(() => expect(titres(container)).not.toContain('Excel avancé'))
    expect(filtre('Toutes').textContent).toBe('Toutes8')
    expect(filtre('Archivées').textContent).toBe('Archivées1')
    fireEvent.click(filtre('Archivées'))
    expect(titres(container)).toEqual(['Excel avancé'])
    expect(within(carte('Excel avancé')).getByText('Archivée')).toBeTruthy()
    expect((await service.obtenirFormation(2)).statut).toBe('archivee')
  })

  it('une formation archivée a le bouton « Restaurer » et pas « Modifier » ; restaurer la remet en brouillon', async () => {
    await service.archiver(2)
    const { container } = await afficherListe()
    fireEvent.click(filtre('Archivées'))
    const c = carte('Excel avancé')
    fireEvent.click(within(c).getByRole('button', { name: /Plus d’actions/ }))
    expect(within(c).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Restaurer', 'Supprimer'])
    fireEvent.click(within(c).getByRole('button', { name: /^Restaurer$/ }))
    await waitFor(() => expect(titres(container)).toEqual([]))
    expect((await service.obtenirFormation(2)).statut).toBe('brouillon')
    fireEvent.click(filtre('Brouillons'))
    expect(titres(container)).toContain('Excel avancé')
  })

  it('supprimer : le bouton ne s’active qu’en tapant « supprimer », puis la formation disparaît', async () => {
    const { container } = await afficherListe()
    menu('Excel avancé', 'Supprimer')
    const dialogue = await screen.findByRole('dialog')
    expect(within(dialogue).getByText('Cette action est définitive. La formation et toutes ses informations seront supprimées et ne pourront pas être récupérées.')).toBeTruthy()
    const bouton = within(dialogue).getByRole('button', { name: 'Supprimer' })
    expect(bouton.disabled).toBe(true)
    fireEvent.change(within(dialogue).getByLabelText(/Pour confirmer la suppression/), { target: { value: 'oui' } })
    expect(bouton.disabled).toBe(true)
    fireEvent.change(within(dialogue).getByLabelText(/Pour confirmer la suppression/), { target: { value: ' Supprimer ' } })
    expect(bouton.disabled).toBe(false)
    fireEvent.click(bouton)
    await waitFor(() => expect(titres(container)).not.toContain('Excel avancé'))
    await expect(service.obtenirFormation(2)).rejects.toMatchObject({ code: 'INTROUVABLE' })
  })

  it('« Annuler » ne supprime rien', async () => {
    await afficherListe()
    menu('Excel avancé', 'Supprimer')
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((await service.obtenirFormation(2)).title).toBe('Excel avancé')
  })

  it('une formation avec des sessions doit d’abord être archivée : message et proposition d’archiver', async () => {
    const { container } = await afficherListe()
    menu('Prise de parole en public', 'Supprimer')
    expect(await screen.findByRole('heading', { name: 'Suppression impossible' })).toBeTruthy()
    expect(screen.getByText(/a 1 session : elle doit d'abord être archivée/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Archiver la formation' }))
    await waitFor(() => expect(titres(container)).not.toContain('Prise de parole en public'))
    // Archivée, elle peut être supprimée
    fireEvent.click(filtre('Archivées'))
    menu('Prise de parole en public', 'Supprimer')
    expect(await screen.findByLabelText(/Pour confirmer la suppression/)).toBeTruthy()
  })
})

// Formations-nouvelle : cartes plus petites (≈ 290 × 255 px), 4 cartes ou plus par ligne ; mêmes informations,
// mêmes couleurs de thème, mêmes liens et boutons
const MAQUETTE = readFileSync(resolve(process.cwd(), 'src/styles/maquette.css'), 'utf-8').replaceAll('\r\n', '\n')
const regleCarte = (selecteur) => {
  const debut = [`\n${selecteur}{`, `}${selecteur}{`].map((m) => MAQUETTE.lastIndexOf(m)).find((i) => i >= 0)
  if (debut === undefined) return ''
  const ouverture = MAQUETTE.indexOf('{', debut + 1)
  return MAQUETTE.slice(ouverture + 1, MAQUETTE.indexOf('}', ouverture))
}

describe('Cartes plus petites (Formations-nouvelle)', () => {
  it('chaque carte garde son nom, son thème et sa couleur, sa durée, son prix, ses sessions, ses étiquettes et ses boutons', async () => {
    const formations = await service.listerFormations()
    await afficherListe()
    for (const f of formations.filter((x) => life(x) !== 'archivee')) {
      const c = carte(f.title)
      expect(c.style.getPropertyValue('--fc')).toBe(artAccent(f))
      expect(c.querySelector('.fc-art text').textContent).toBe(THEME_LIBELLE[themeDe(f.title)])
      expect(Array.from(c.querySelectorAll('dt')).map((x) => x.textContent)).toEqual(['Durée', 'Prix', 'Sessions'])
      expect(c.querySelectorAll('.fc-info dd')).toHaveLength(3)
      expect(within(c).getByRole('button', { name: /sessions? pour / })).toBeTruthy()
      expect(c.querySelector('.fc-head .lc')).toBeTruthy()
      expect(within(c).getByRole('button', { name: /^(Voir la formation|Compléter la formation)$/ })).toBeTruthy()
      expect(within(c).getByRole('button', { name: `Plus d’actions pour ${f.title}` })).toBeTruthy()
    }
    const excel = carte('Excel avancé')
    expect(within(excel).getByText('Mise à jour le', { exact: false }).closest('.fc-ligne').lastElementChild.className).toBe('fc-tag')
  })

  it('nom sur une ligne, coupé avec « … », le nom complet au survol', async () => {
    await afficherListe()
    const nom = screen.getByRole('button', { name: 'Business Analyst — les fondamentaux en contexte agile' })
    expect(nom.getAttribute('title')).toBe('Business Analyst — les fondamentaux en contexte agile')
    expect(regleCarte('.fcard .fc-t')).toBe('display:block;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis')
    expect(regleCarte('.fcard h3')).toContain('font-size:calc(15.5 * var(--px-texte))')
  })

  it('bandeau de 40 px sans filigrane, carré de 24 px aux coins de 7 px, thème en 13,5 px gras', async () => {
    await afficherListe()
    const art = carte('Excel avancé').querySelector('.fc-art')
    expect(art.getAttribute('viewBox')).toBe('0 0 400 40')
    expect(art.querySelectorAll('g')).toHaveLength(1) // seulement l'icône : plus de filigrane
    const carre = art.querySelectorAll('rect')[1]
    expect([carre.getAttribute('width'), carre.getAttribute('rx')]).toEqual(['24', '7'])
    expect([art.querySelector('text').getAttribute('font-size'), art.querySelector('text').getAttribute('font-weight')]).toEqual(['13.5', '700'])
    expect(regleCarte('.fcard .fc-top')).toContain('height:40px')
  })

  it('styles : grille 270 px, carte blanche bordée, bloc Durée / Prix / Sessions, étiquettes et boutons plus petits', () => {
    expect(regleCarte('.fgrid')).toBe('grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px')
    expect(regleCarte('.fcard')).toContain('--fc-bord:#E2E8F0')
    expect(regleCarte('.fcard')).toContain('padding:0 13px 12px')
    expect(regleCarte('.fcard[style*="--fc"]')).toContain('border:1px solid var(--fc-bord)')
    expect(regleCarte('.fcard .fc-info')).toContain('padding:6px 0')
    expect(regleCarte('.fcard .fc-info')).toContain('background:var(--fc-bloc);border:1px solid var(--fc-bloc-bord);border-radius:9px')
    expect(regleCarte('.fcard')).toContain('--fc-bloc:#F8FAFC;--fc-bloc-bord:#EEF2F6;--fc-gris:#64748B')
    expect(regleCarte('.fcard .fc-info dt')).toContain('font-size:calc(11 * var(--px-texte))')
    expect(regleCarte('.fcard .fc-info dd')).toBe('font-size:calc(14 * var(--px-texte));font-weight:700')
    expect(regleCarte('.fcard .fc-info>div+div')).toBe('border-left:1px solid var(--fc-bord)')
    expect(regleCarte('.fcard .fc-sub')).toContain('font-size:calc(13 * var(--px-texte));color:var(--fc-gris)')
    expect(regleCarte('.fcard .fc-ligne .fc-tag')).toContain('font-size:calc(13 * var(--px-texte))')
    expect(regleCarte('.fcard .fc-head')).toContain('gap:6px')
    expect(regleCarte('.fcard .fc-head .lc')).toContain('border-radius:12px;font-size:calc(13 * var(--px-texte))')
    expect(regleCarte('.fcard .fc-foot')).toContain('gap:7px')
    expect(regleCarte('.fcard .fc-foot .btn')).toBe('min-height:32px;font-size:calc(13.5 * var(--px-texte));font-weight:700;border-radius:8px')
    expect(regleCarte('.fcard .dots-btn')).toBe('width:32px;height:32px;border-radius:8px')
    // mode sombre : couleurs sombres actuelles
    expect(MAQUETTE).toContain(':root[data-theme="dark"] .fcard{--fc-bord:var(--line);--fc-bloc:var(--surface-2)')
  })
})

// Formations-filtres-prototype : filtres en « boutons », recherche de la même hauteur, plus d'espace avant les cartes
describe('Filtres en boutons (Formations-filtres-prototype)', () => {
  it('chaque filtre affiche son nom et son nombre ; le filtre actif est marqué ; les filtres et la recherche marchent', async () => {
    const { container } = await afficherListe()
    const boutons = within(screen.getByRole('toolbar', { name: 'Filtrer par statut' })).getAllByRole('button')
    // nom, nombre dans son petit carré, point de couleur devant (sauf « Toutes »)
    expect(boutons.map((b) => b.textContent.replace(/\d+$/, ''))).toEqual(['Toutes', 'Brouillons', 'Incomplètes', 'Validées', 'Archivées'])
    expect(boutons.map((b) => b.querySelector('.fp-n').textContent).slice(0, 2)).toEqual(['9', '2'])
    expect(boutons[3].querySelector('.fp-n').textContent).toBe('5')
    expect(boutons.map((b) => Boolean(b.querySelector('.fp-dot')))).toEqual([false, true, true, true, true])
    expect(boutons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false'])
    expect(boutons[0].className).toBe('fpill on')
    fireEvent.click(filtre('Validées'))
    expect(filtre('Validées').className).toBe('fpill on')
    expect(filtre('Validées').getAttribute('aria-pressed')).toBe('true')
    expect(filtre('Toutes').getAttribute('aria-pressed')).toBe('false')
    expect(titres(container)).toHaveLength(5)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher une formation' }), { target: { value: 'excel' } })
    expect(titres(container)).toEqual(['Excel avancé'])
  })

  it('styles : boutons de 40 px, nombre dans un petit carré, actif en vert, recherche assortie, 15 px et 30 px d’espace', () => {
    const fpill = regleCarte('.fpill')
    for (const morceau of ['height:40px', 'padding:0 14px', 'border-radius:11px', 'border:1px solid var(--fp-bord)', 'background:var(--fp-fond)',
      'color:var(--fp-texte)', 'font-size:calc(15.5 * var(--px-texte))', 'font-weight:600', 'box-shadow:0 1px 2px rgba(15,23,42,.05)']) expect(fpill).toContain(morceau)
    const fbar = regleCarte('.fbar2')
    expect(fbar).toContain('--fp-fond:#fff;--fp-bord:#E2E8F0;--fp-bord-fort:#CBD5E1;--fp-texte:#334155;--fp-survol:#F8FAFC;--fp-n-fond:#F1F5F9;--fp-n-texte:#475569')
    expect(fbar).toContain('margin:-1px 0 14px') // 16 px d'écart de .wrap : 15 px après l'intro, 30 px avant les cartes
    expect(regleCarte('.fpills')).toContain('gap:10px')
    expect(regleCarte('.fp-dot')).toContain('width:8px;height:8px')
    expect(regleCarte('.fp-n')).toBe('min-width:24px;height:22px;padding:0 6px;border-radius:7px;display:grid;place-items:center;background:var(--fp-n-fond);color:var(--fp-n-texte);font-size:calc(13.5 * var(--px-texte));font-weight:700')
    expect(regleCarte('.fpill.on')).toBe('background:#0F766E;border-color:#0F766E;color:#fff;box-shadow:0 4px 10px rgba(15,118,110,.22)')
    expect(regleCarte('.fpill.on .fp-n')).toBe('background:rgba(255,255,255,.22);color:#fff')
    expect(regleCarte('.fpill:not(.on):hover')).toBe('border-color:var(--fp-bord-fort);background:var(--fp-survol)')
    expect(regleCarte('.fbar2 .search')).toContain('height:40px')
    expect(regleCarte('.fbar2 .search')).toContain('border:1px solid var(--fp-bord-fort);border-radius:11px')
    expect(regleCarte('.fbar2 .search input')).toBe('font-size:calc(15 * var(--px-texte))')
    // mode sombre : fonds sombres, textes clairs ; le filtre actif reste vert
    expect(MAQUETTE).toContain(':root[data-theme="dark"] .fbar2{--fp-fond:var(--surface);--fp-bord:var(--line)')
  })

  it('la loupe est à gauche de la recherche', async () => {
    await afficherListe()
    const recherche = screen.getByRole('searchbox', { name: 'Rechercher une formation' }).closest('label')
    expect(recherche.firstElementChild.tagName.toLowerCase()).toBe('svg')
  })
})

describe('Liste : erreur de chargement', () => {
  it('personne n’est connecté : le message et le lien « Se connecter »', async () => {
    const espion = vi.spyOn(service, 'listerFormations').mockRejectedValue(new service.ErreurMetier('NON_CONNECTE', "Vous n'êtes pas connecté."))
    onTestFinished(() => espion.mockRestore())
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/formations'] })} />)
    expect((await screen.findByRole('alert')).textContent).toBe("Vous n'êtes pas connecté. Se connecter")
    expect(screen.getByRole('link', { name: 'Se connecter' }).getAttribute('href')).toBe('/se-connecter')
  })
})

// Formations-taille-texte : taille intermédiaire (N px à l'écran), 4 cartes par ligne sur un portable
describe('Cartes : taille du texte intermédiaire', () => {
  const taille = (n) => `font-size:calc(${n} * var(--px-texte))`
  it('libellés 11, petits textes 13, boutons 13,5, valeurs 14, nom et thème 15,5', () => {
    expect(regleCarte('.fcard .fc-info dt')).toContain(taille(11))
    expect(regleCarte('.fcard .fc-sub')).toContain(taille(13))
    expect(regleCarte('.fcard .fc-ligne .fc-tag')).toContain(taille(13))
    expect(regleCarte('.fcard .fc-head .lc')).toContain(taille(13))
    expect(regleCarte('.fcard .fc-prog')).toBe(taille(13))
    expect(regleCarte('.fcard .fc-foot .btn')).toContain(taille(13.5))
    expect(regleCarte('.fcard .fc-prog button')).toBe(taille(13.5))
    expect(regleCarte('.fcard .fc-info dd')).toContain(taille(14))
    expect(regleCarte('.fcard h3')).toContain(taille(15.5))
    expect(regleCarte('.fcard .fc-top text')).toBe(taille(15.5))
    expect(regleCarte('.fgrid')).toContain('minmax(300px,1fr)')
  })
})
