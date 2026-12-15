import cn from "classnames";
import { useState } from "react";
import { T } from "src/locale";
import DefaultSite from "./DefaultSite";
import Environment from "./Environment";

const TABS = [
	{ id: "environment", label: "settings.environment", Component: Environment },
	{ id: "default-site", label: "settings.default-site", Component: DefaultSite },
];

export default function Layout() {
	// Taken from https://preview.tabler.io/settings.html
	// Refer to that when updating this content
	const [tab, setTab] = useState(TABS[0].id);
	const Active = (TABS.find((t) => t.id === tab) || TABS[0]).Component;

	return (
		<div className="card mt-4">
			<div className="card-status-top bg-teal" />
			<div className="card-table">
				<div className="card-header">
					<div className="row w-full">
						<h2 className="mt-1 mb-0">
							<T id="settings" />
						</h2>
					</div>
				</div>
				<div className="row g-0">
					<div className="col-12 col-md-3 border-end">
						<div className="card-body mt-0 pt-0">
							<div className="list-group list-group-transparent">
								{TABS.map((t) => (
									<a
										key={t.id}
										href="#"
										className={cn(
											"list-group-item list-group-item-action d-flex align-items-center",
											{
												active: t.id === tab,
											},
										)}
										onClick={(e) => {
											e.preventDefault();
											setTab(t.id);
										}}
									>
										<T id={t.label} />
									</a>
								))}
							</div>
						</div>
					</div>
					<div className="col-12 col-md-9 d-flex flex-column">
						<Active />
					</div>
				</div>
			</div>
		</div>
	);
}
