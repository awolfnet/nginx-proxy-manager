import { Alert } from "react-bootstrap";
import { Loading } from "src/components";
import { useEnvironment } from "src/hooks";
import { T } from "src/locale";

export default function Environment() {
	const { data, isLoading, error } = useEnvironment();

	if (!isLoading && error) {
		return (
			<div className="card-body">
				<Alert variant="danger" show>
					{error.message}
				</Alert>
			</div>
		);
	}

	if (isLoading) {
		return (
			<div className="card-body">
				<Loading noLogo />
			</div>
		);
	}

	return (
		<div className="card-body">
			<p className="text-secondary">
				<T id="settings.environment.description" />
			</p>
			{data?.length ? (
				<div className="table-responsive">
					<table className="table table-vcenter table-sm card-table">
						<thead>
							<tr>
								<th>
									<T id="settings.environment.name" />
								</th>
								<th>
									<T id="settings.environment.value" />
								</th>
							</tr>
						</thead>
						<tbody>
							{data.map((item) => (
								<tr key={item.name}>
									<td className="font-monospace text-nowrap">{item.name}</td>
									<td className="font-monospace text-break">
										{item.masked ? (
											<span className="badge bg-secondary-lt">
												<T id="settings.environment.masked" />
											</span>
										) : (
											item.value
										)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<p>
					<T id="settings.environment.empty" />
				</p>
			)}
		</div>
	);
}
