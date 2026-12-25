export const dynamic = "force-dynamic";

import { cookies } from "next/headers";
import { HrBar } from "@/components/hr-checkin";
import { Sidebar } from "@/components/sidebar";
import { signOut } from "@/app/actions";
import { switchDemoUser } from "@/app/demo-actions";
import { requireAccess } from "@/lib/access";
import { data } from "@/lib/data";
import { DEMO_USERS } from "@/lib/demo-users";
import { isDemoMode } from "@/lib/env";
import { MENU_DOCKED_COOKIE } from "@/lib/nav-sections";
import { summarize } from "@/lib/rbac";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const access = await requireAccess();
  const brands = await data().listBrands(); // only the brands this person may see
  const demo = isDemoMode();
  const docked = (await cookies()).get(MENU_DOCKED_COOKIE)?.value === "1";
  return (
    <div className="min-h-dvh">
      <Sidebar
        brands={brands.map((b) => ({ slug: b.slug, name: b.name, countries: b.countries }))}
        access={summarize(access)}
        demo={demo}
        signOut={signOut}
        demoUsers={demo ? DEMO_USERS.map((u) => ({ id: u.userId, label: `${u.label} (${u.email})`, active: u.userId === access.userId })) : undefined}
        initialDocked={docked}
        switchDemoUser={demo ? switchDemoUser : undefined}
      />
      <main className="lg:peer-data-[docked=false]:[--topbar:4rem] lg:peer-data-[docked=true]:pl-[248px]">
        <div className="mx-auto max-w-[1320px] px-4 py-6 sm:px-8 sm:py-8">
          <HrBar access={access} />
          {children}
        </div>
      </main>
    </div>
  );
}
