import { useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { initiales } from '../modeles/bibliotheque'
import { frDate, life, money, pluriel, today } from './catalogue'
import { libelleTheme, programmeNonCreeASignaler, sessionsAVenir, statut } from './listeFormations'
import { themeDe } from './themes'

const JOUR_MS = 86400000
const nbJours = (s) => Math.round((new Date(s.fin) - new Date(s.debut)) / JOUR_MS) + 1

// Pop-up des sessions en cours et à venir : un tableau, une ligne par session, dans l'ordre des dates
function SessionsDialog({ f, sessions, jour, onFermer }) {
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog sess-liste" aria-modal="true" aria-labelledby="sl">
        <div className="sess-liste-tete"><span className="sess-liste-ic"><Icone nom="cal" taille={22} /></span>
          <div><h2 id="sl">Sessions en cours et à venir</h2><p>« {f.title} » · {sessions.length} {pluriel(sessions.length, 'session')}</p></div></div>
        <div className="sess-tab-zone">
          <table className="sess-tab">
            <thead><tr><th scope="col">Statut</th><th scope="col">Dates</th><th scope="col">Durée</th><th scope="col">Lieu</th><th scope="col">Places</th></tr></thead>
            <tbody>
              {sessions.map((s) => {
                const enCours = s.debut <= jour, j = nbJours(s)
                return (
                  <tr key={`${s.debut}-${s.fin}-${s.lieu}-${s.id ?? ''}`}>
                    <td><span className={`sess-st ${enCours ? 'en-cours' : 'a-venir'}`}>{enCours ? 'En cours' : 'À venir'}</span></td>
                    <td className="sess-dates">{s.debut === s.fin ? frDate(s.debut) : <>du {frDate(s.debut)}<br />au {frDate(s.fin)}</>}</td>
                    <td>{j} {pluriel(j, 'jour')}</td>
                    <td>{s.lieu || <span className="na">—</span>}</td>
                    <td>{s.places || <span className="na">—</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="foot"><button type="button" className="btn btn-line" autoFocus onClick={onFermer}>Fermer</button></div>
      </dialog>
    </Modal>
  )
}

// Nombre de sessions en cours ou à venir (« en cours ou à venir » au survol et pour les lecteurs d'écran) ; le bouton
// ouvre leur liste (0 : rien à ouvrir)
function BoutonSessions({ f }) {
  const [ouvert, setOuvert] = useState(false)
  const jour = today()
  const sess = sessionsAVenir(f, jour)
  const mot = pluriel(sess.length, 'session')
  return (
    <>
      <button type="button" className={`fl-sess ${sess.length ? '' : 'fl-sess-zero'}`} disabled={!sess.length} aria-haspopup="dialog" title={`${mot} en cours ou à venir`}
        aria-label={`${sess.length} ${mot} en cours ou à venir pour ${f.title}`} onClick={() => setOuvert(true)}>
        <b>{sess.length}</b><span>{mot}</span>
      </button>
      {ouvert && <SessionsDialog f={f} sessions={sess} jour={jour} onFermer={() => setOuvert(false)} />}
    </>
  )
}

// Dégradés des initiales sur cette page seulement : ceux de la maquette « Formations » (Bureautique, Intelligence
// artificielle, Test et qualité, Product Owner, Business Analyst) ; les autres thèmes, dans les mêmes tons foncés
const DEGRADES = {
  excel: ['#15803D', '#3F8F1F'], ia: ['#7C3AED', '#DB2777'], test: ['#C2410C', '#C76A00'], po: ['#4F46E5', '#B63AA8'], ba: ['#0F766E', '#0E7FA0'],
  devops: ['#1D4ED8', '#0E7490'], archi: ['#312E81', '#4F46E5'], mgmt: ['#BE185D', '#C2410C'], projet: ['#0E7490', '#15803D'],
  sst: ['#B91C1C', '#C2410C'], parole: ['#7E22CE', '#2563EB'], langue: ['#0369A1', '#7E22CE'], def: ['#0F766E', '#4F46E5'],
}
const degradeInitiales = (f) => DEGRADES[themeDe(f.title)]

// Initiales dans un carré au dégradé du thème, halo de la même couleur ; thème inconnu : couleur « Formation ».
// Tirets et parenthèses ne sont pas des mots : « Bureautique — initiation » donne « BI »
function Initiales({ f }) {
  const [debut, fin] = degradeInitiales(f)
  return <span className="fl-initiales" style={{ backgroundImage: `linear-gradient(135deg, ${debut}, ${fin})`, '--fl-halo': `${debut}40` }} aria-hidden="true">{initiales(f.title.replace(/[^\p{L}\p{N}'’]+/gu, ' '))}</span>
}

function Statut({ f, onAction }) {
  const st = statut(f)
  return (
    <>
      <p className={`fl-statut fl-${st.cls}`}><span className="fl-point" aria-hidden="true" />{st.texte}</p>
      {/* RG32 : « Programme non créé » quand le statut ne le dit pas déjà ; pas de lien si la formation est archivée */}
      {programmeNonCreeASignaler(f) && (life(f) === 'archivee'
        ? <span className="fl-noprog"><Icone nom="programme" taille={14} epaisseur={2.4} />Programme non créé</span>
        : <button type="button" className="fl-noprog" title="Cliquez pour créer le programme" onClick={() => onAction('creerProgramme', f)}><Icone nom="programme" taille={14} epaisseur={2.4} />Programme non créé</button>)}
    </>
  )
}

// « Compléter → » pour une formation à compléter ou un brouillon (SCRUM-22 : il s'ouvre dans le formulaire),
// « Voir la formation → » sinon
const aCompleter = (f) => ['incomplete', 'brouillon'].includes(life(f))
function ActionPrincipale({ f, onAction }) {
  const completer = aCompleter(f)
  const libelle = completer ? 'Compléter' : 'Voir la formation'
  return (
    <button type="button" className={`fl-lien ${completer ? 'fl-lien-completer' : ''}`} aria-label={`${libelle} : ${f.title}`}
      onClick={() => onAction(completer ? 'saisir' : 'voir', f)}>
      {libelle}<Icone nom="arrow" taille={16} epaisseur={2.2} />
    </button>
  )
}

// Menu « ··· » : SCRUM-23 : Modifier, Archiver, Supprimer ; une formation archivée se restaure avant d'être modifiée
function MenuActions({ f, menuOuvert, onMenu, onAction }) {
  const archivee = life(f) === 'archivee'
  const item = (nom, ic, lab, cls = '') => <button type="button" className={`mn-i ${cls}`} role="menuitem" onClick={() => onAction(nom, f)}><Icone nom={ic} taille={16} />{lab}</button>
  return (
    <div className="menu-wrap">
      <button type="button" className={`dots-btn ${menuOuvert ? 'open' : ''}`} data-menu aria-label={`Plus d’actions pour ${f.title}`} aria-expanded={menuOuvert} title="Plus d’actions" onClick={() => onMenu(f.id)}>
        <Icone nom="dots" taille={22} epaisseur={3} />
      </button>
      {menuOuvert && (
        <div className="menu-pop" role="menu">
          {archivee ? item('restaurer', 'restore', 'Restaurer') : <>{item('modifier', 'pen', 'Modifier')}{item('archiver', 'box', 'Archiver')}</>}
          {item('supprimer', 'trash', 'Supprimer', 'danger')}
        </div>
      )}
    </div>
  )
}

// Nom de la formation : ouvre la fiche (un brouillon s'ouvre dans le formulaire) ; jamais coupé, sur 2 lignes s'il est long
function Nom({ f, onAction }) {
  return <button type="button" className="fl-nom" title={f.title} onClick={() => onAction(life(f) === 'brouillon' ? 'saisir' : 'voir', f)}>{f.title}</button>
}

const duree = (f) => (f.duree ? `${f.duree} h` : '')

// Une carte de la page Formations : initiales et sessions, nom et thème, durée / format / prix, statut, action et menu
function CarteFormation({ f, menuOuvert, onMenu, onAction }) {
  const prix = money(f)
  return (
    <article className="fl-carte">
      <div className="fl-haut"><Initiales f={f} /><BoutonSessions f={f} /></div>
      <h3><Nom f={f} onAction={onAction} /></h3>
      <p className="fl-theme">{libelleTheme(f)}</p>
      <ul className="fl-etiquettes" aria-label="Durée, format et prix">
        {duree(f) && <li>{duree(f)}</li>}
        {f.modalite && <li>{f.modalite}</li>}
        {prix && <li>{prix}</li>}
      </ul>
      <Statut f={f} onAction={onAction} />
      <div className="fl-pied"><ActionPrincipale f={f} onAction={onAction} /><MenuActions f={f} menuOuvert={menuOuvert} onMenu={onMenu} onAction={onAction} /></div>
    </article>
  )
}

// Une ligne de la vue Liste : Formation, Durée et format, Prix, Sessions, Statut, Action
export function LigneFormation({ f, menuOuvert, onMenu, onAction }) {
  const prix = money(f)
  const format = [duree(f), f.modalite].filter(Boolean).join(' · ')
  return (
    <tr>
      <th scope="row"><div className="fl-ligne-nom"><Initiales f={f} /><div><Nom f={f} onAction={onAction} /><span className="fl-theme">{libelleTheme(f)}</span></div></div></th>
      <td data-col="Durée et format">{format || <span className="na">—</span>}</td>
      <td data-col="Prix">{prix || <span className="na">—</span>}</td>
      <td data-col="Sessions"><BoutonSessions f={f} /></td>
      <td data-col="Statut"><Statut f={f} onAction={onAction} /></td>
      <td data-col="Action"><div className="fl-pied"><ActionPrincipale f={f} onAction={onAction} /><MenuActions f={f} menuOuvert={menuOuvert} onMenu={onMenu} onAction={onAction} /></div></td>
    </tr>
  )
}

export default CarteFormation
