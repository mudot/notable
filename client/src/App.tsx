import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
const Home = lazy(() => import("@/pages/Home"));
import CalendarVisualFixture from "./pages/CalendarVisualFixture";
import AttachmentsVisualFixture from "@/pages/AttachmentsVisualFixture";
import RecurrenceVisualFixture from "@/pages/RecurrenceVisualFixture";

function Router() {
  return <Switch>
    {import.meta.env.DEV && <Route path="/__dev/calendar-visual" component={CalendarVisualFixture} />}
    {import.meta.env.DEV && <Route path="/__dev/attachments-visual" component={AttachmentsVisualFixture} />}
    {import.meta.env.DEV && <Route path="/__dev/recurrence-visual" component={RecurrenceVisualFixture} />}
    <Route path="/groups">{() => <Suspense fallback={<div className="loading-screen">Abrindo Grupos…</div>}><Home /></Suspense>}</Route>
    <Route path="/groups/:id">{() => <Suspense fallback={<div className="loading-screen">Abrindo Grupo…</div>}><Home /></Suspense>}</Route>
    <Route path="/scanner">{() => <Suspense fallback={<div className="loading-screen">Abrindo Scanner…</div>}><Home /></Suspense>}</Route>
    <Route path="/">{() => <Suspense fallback={<div className="loading-screen">Carregando seu espaço…</div>}><Home /></Suspense>}</Route>
    <Route path="/404" component={NotFound} />
    <Route component={NotFound} />
  </Switch>;
}

export default function App() {
  return <ErrorBoundary>
    <ThemeProvider defaultTheme="light" switchable>
      <TooltipProvider><Toaster /><Router /></TooltipProvider>
    </ThemeProvider>
  </ErrorBoundary>;
}
