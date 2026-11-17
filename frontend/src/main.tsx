import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

class ErrorBoundary extends React.Component<{children:React.ReactNode},{error:string}> {
  state={error:''}
  static getDerivedStateFromError(error:Error){return {error:error.message}}
  render(){return this.state.error?<div className="fatal"><h1>Tampilan belum dapat dimuat.</h1><p>{this.state.error}</p><button onClick={()=>window.location.reload()}>Muat ulang aplikasi</button></div>:this.props.children}
}
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><ErrorBoundary><App/></ErrorBoundary></React.StrictMode>)
