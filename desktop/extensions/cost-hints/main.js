'use strict';
// Built-in extension "Cost hints" for the plan.review hook.
// Reads the dry-run plan and flags resource types that usually cost the most while they run,
// from the table below. Plain Node, no packages, no network.
// Protocol: one JSON message per line. The app says hello, we say hello, the app sends one
// request, we send one response, the app says bye and closes our input.
const readline = require('readline');

// Resource type -> [level, short hint, why it matters]. "warn" is for types that are usually
// billed by the hour whether or not they do any work.
const TABLE = {
  EC2NATGateway: ['warn', 'Hourly charge plus data processed', 'NAT gateways bill every hour they exist and for every gigabyte they pass.'],
  RDSInstance: ['warn', 'Hourly database instance charge plus storage', 'Database instances bill by the hour until deleted, and their storage keeps billing too.'],
  RDSDBCluster: ['warn', 'Cluster storage and instance hours', 'Aurora clusters bill for storage and for every instance in them.'],
  DocDBCluster: ['warn', 'Cluster storage and instance hours', 'DocumentDB clusters bill for storage and for every instance.'],
  DocDBInstance: ['warn', 'Hourly instance charge', 'Each DocumentDB instance bills by the hour.'],
  NeptuneCluster: ['warn', 'Cluster storage and instance hours', 'Neptune clusters bill for storage and for every instance.'],
  NeptuneInstance: ['warn', 'Hourly instance charge', 'Each Neptune instance bills by the hour.'],
  EKSCluster: ['warn', 'Hourly control plane charge', 'Every Kubernetes cluster bills for its control plane, before any nodes.'],
  EKSNodegroup: ['warn', 'EC2 instances behind the node group', 'Node groups keep EC2 instances running.'],
  OSDomain: ['warn', 'Hourly instance and storage charge', 'OpenSearch domains bill for every data node and its storage.'],
  ESDomain: ['warn', 'Hourly instance and storage charge', 'Elasticsearch domains bill for every data node and its storage.'],
  RedshiftCluster: ['warn', 'Hourly node charge', 'Provisioned Redshift clusters bill for every node by the hour.'],
  RedshiftServerlessWorkgroup: ['info', 'Billed for compute while queries run', 'Serverless workgroups bill for compute capacity used and for storage.'],
  ElasticacheCacheCluster: ['warn', 'Hourly node charge', 'Cache nodes bill by the hour.'],
  ElasticacheReplicationGroup: ['warn', 'Hourly node charge for every replica', 'Replication groups bill for every node, replicas included.'],
  MemoryDBCluster: ['warn', 'Hourly node charge', 'MemoryDB clusters bill for every node by the hour.'],
  DAXCluster: ['warn', 'Hourly node charge', 'DAX clusters bill for every node by the hour.'],
  MSKCluster: ['warn', 'Broker hours plus storage', 'Kafka clusters bill for every broker and its storage.'],
  MQBroker: ['warn', 'Hourly broker charge', 'Message brokers bill by the hour.'],
  EMRCluster: ['warn', 'EC2 instances plus the EMR charge', 'Running EMR clusters bill for their instances and an EMR fee per instance.'],
  SageMakerEndpoint: ['warn', 'Hourly instance charge for hosting', 'Inference endpoints bill for their instances every hour they exist.'],
  SageMakerNotebookInstance: ['warn', 'Hourly instance charge while in service', 'Notebook instances bill while they are running.'],
  SageMakerDomain: ['info', 'Apps inside the domain may be running', 'Studio apps inside a domain bill while they run.'],
  KendraIndex: ['warn', 'Hourly index charge', 'Search indexes bill by the hour for their edition.'],
  FSxFileSystem: ['warn', 'Storage and throughput capacity', 'File systems bill for provisioned storage and throughput.'],
  DirectoryServiceDirectory: ['warn', 'Hourly directory charge', 'Managed directories bill by the hour.'],
  CloudHSMV2Cluster: ['warn', 'Hourly charge per HSM', 'Each hardware security module bills by the hour.'],
  CloudHSMV2ClusterHSM: ['warn', 'Hourly charge per HSM', 'Each hardware security module bills by the hour.'],
  EC2Host: ['warn', 'Dedicated host hourly charge', 'Dedicated hosts bill for the whole host while allocated.'],
  EC2ClientVpnEndpoint: ['warn', 'Hourly association and connection charge', 'Client VPN endpoints bill per associated subnet and per connection.'],
  EC2VPNConnection: ['info', 'Hourly connection charge', 'Site-to-site VPN connections bill by the hour.'],
  EC2VPCEndpoint: ['info', 'Hourly charge per interface endpoint', 'Interface endpoints bill per hour in each Availability Zone.'],
  NetworkFirewall: ['warn', 'Hourly endpoint charge plus traffic', 'Network firewalls bill per endpoint hour and per gigabyte.'],
  'AWS::NetworkFirewall::Firewall': ['warn', 'Hourly endpoint charge plus traffic', 'Network firewalls bill per endpoint hour and per gigabyte.'],
  GlobalAccelerator: ['info', 'Fixed hourly charge plus traffic', 'Accelerators bill a fixed hourly fee and for data transferred.'],
  ELBv2: ['info', 'Hourly load balancer charge', 'Application and network load balancers bill by the hour plus capacity units.'],
  ELB: ['info', 'Hourly load balancer charge', 'Classic load balancers bill by the hour plus data.'],
  EC2Instance: ['info', 'Hourly instance charge while running', 'Running instances bill by the second or hour, and their volumes keep billing when stopped.'],
  KinesisStream: ['info', 'Shard hours', 'Provisioned streams bill per shard hour.'],
  AppStreamFleet: ['info', 'Instance hours while running', 'Fleets bill for running streaming instances.'],
  EC2Address: ['info', 'Public address charge', 'Public IPv4 addresses bill by the hour.'],
  LightsailInstance: ['info', 'Monthly plan charge', 'Lightsail instances bill on their plan while they exist.'],
};

function review(payload) {
  const items = Array.isArray(payload && payload.items) ? payload.items : [];
  const counts = {};
  const findings = [];
  for (const it of items) {
    const row = TABLE[it.type];
    if (!row) continue;
    if (it.state && /filtered|kept|skipped/i.test(it.state)) continue; // resources the config keeps are not in question
    counts[it.type] = (counts[it.type] || 0) + 1;
    if (findings.length < 150) findings.push({ level: row[0], message: `${it.type} ${it.id} in ${it.region}: ${row[2]}`, item: { type: it.type, id: it.id, region: it.region }, hint: row[1] });
  }
  const types = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const flagged = types.reduce((a, [, n]) => a + n, 0);
  let notes = flagged
    ? `${flagged} of ${items.length} planned deletions are types that usually cost the most to leave running: ${types.map(([t, n]) => `${n} ${t}`).join(', ')}. If you meant to keep any of them, add a keep rule before the real run.`
    : `None of the ${items.length} planned deletions are types this extension knows to be expensive.`;
  if (payload && payload.truncated) notes += ` Only the first ${payload.truncated.sent} of ${payload.truncated.total} items were checked.`;
  return { findings, notes };
}

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
if (require.main === module) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.type === 'hello') send({ type: 'hello', protocol: 1 });
    else if (msg.type === 'request') {
      if (msg.hook !== 'plan.review') return send({ type: 'response', id: msg.id, error: { message: `Cost hints does not handle ${msg.hook}.` } });
      try { send({ type: 'response', id: msg.id, result: review(msg.payload) }); } catch (e) { send({ type: 'response', id: msg.id, error: { message: e.message } }); }
    } else if (msg.type === 'bye') rl.close();
  });
}

module.exports = { review, TABLE };
