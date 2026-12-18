package resources

import (
	"context"
	"fmt"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"
	agentregistrytypes "github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AgentRegistryAutoDetectionResource = "AgentRegistryAutoDetection"

func init() {
	registry.Register(&registry.Registration{
		Name:     AgentRegistryAutoDetectionResource,
		Scope:    nuke.Account,
		Resource: &AgentRegistryAutoDetection{},
		Lister:   &AgentRegistryAutoDetectionLister{},
	})
}

// AgentRegistryAutoDetectionLister lists the registries that have auto-detection turned on. Removing one turns
// auto-detection off, which a registry and its auto-detected records need before they can be deleted.
type AgentRegistryAutoDetectionLister struct {
	AgentRegistry
	svc AgentRegistryAPI
}

func (l *AgentRegistryAutoDetectionLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = agentregistrycontrol.NewFromConfig(*opts.Config)
	}

	paginator := agentregistrycontrol.NewListRegistriesPaginator(svc, &agentregistrycontrol.ListRegistriesInput{
		MaxResults: aws.Int32(agentRegistryMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, agentRegistryListError(err, opts.Region.Name)
		}

		for i := range resp.Registries {
			item := &resp.Registries[i]
			if !agentRegistryAutoDetectionEnabled(item.AutoDetection) {
				continue
			}

			resources = append(resources, &AgentRegistryAutoDetection{
				svc:            svc,
				RegistryID:     item.RegistryId,
				RegistryName:   item.Name,
				RegistryARN:    item.RegistryArn,
				RegistryStatus: item.Status,
				Scope:          item.AutoDetection.Configuration.Scope,
				Status:         item.AutoDetection.Status,
				CreatedAt:      item.CreatedAt,
				Tags:           agentRegistryTags(ctx, svc, opts.Logger, item.RegistryArn),
			})
		}
	}

	return resources, nil
}

// AgentRegistryAutoDetection is the auto-detection setting of a registry. Removing it turns auto-detection
// off; the registry itself is removed by AgentRegistryRegistry.
type AgentRegistryAutoDetection struct {
	svc AgentRegistryAPI
	agentRegistryRetries

	RegistryID     *string                                `description:"The ID of the registry" libnuke:"uniqueKey"`
	RegistryName   *string                                `description:"The name of the registry"`
	RegistryARN    *string                                `description:"The ARN of the registry"`
	RegistryStatus agentregistrytypes.RegistryStatus      `description:"The status of the registry"`
	Scope          agentregistrytypes.AutoDetectionScope  `description:"The auto-detection scope (ACCOUNT or ORGANIZATION)"`
	Status         agentregistrytypes.AutoDetectionStatus `description:"The auto-detection status (ACTIVE or INACTIVE)"`
	CreatedAt      *time.Time                             `description:"The time that the registry was created"`
	Tags           map[string]string                      `description:"The tags associated with the registry"`
}

// Remove turns auto-detection off. The service keeps auto-detection on while a quarantine that this registry
// placed is in force, so those quarantines are lifted first and Remove holds until they are gone. A quarantine
// that another registry placed doesn't keep auto-detection on and is left alone. The update is asynchronous.
func (r *AgentRegistryAutoDetection) Remove(ctx context.Context) error {
	return r.record(r.remove(ctx))
}

func (r *AgentRegistryAutoDetection) remove(ctx context.Context) error {
	if err := r.exhausted("turning off auto-detection"); err != nil {
		return err
	}

	current, err := r.get(ctx)
	if agentRegistryIsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	if !agentRegistryAutoDetectionEnabled(current.AutoDetection) {
		return nil
	}

	switch current.Status {
	case agentregistrytypes.RegistryStatusReady, agentregistrytypes.RegistryStatusUpdateFailed:
	case agentregistrytypes.RegistryStatusCreating, agentregistrytypes.RegistryStatusUpdating:
		// The create or update ends on its own, so it is safe to hold.
		return r.hold("waiting for registry to settle, status is " + string(current.Status))
	default:
		return fmt.Errorf("auto-detection can't be turned off, registry status is %s",
			agentRegistryStatus(string(current.Status), current.StatusReason))
	}

	pending, err := r.liftQuarantines(ctx)
	if err != nil {
		return err
	}
	if pending > 0 {
		// Lifting a quarantine ends on its own, so it is safe to hold.
		return r.hold(fmt.Sprintf("waiting for %d quarantines placed by this registry to be lifted", pending))
	}

	input := &agentregistrycontrol.UpdateRegistryInput{
		RegistryId: r.RegistryID,
		AutoDetectionConfiguration: &agentregistrytypes.UpdatedAutoDetectionConfiguration{
			OptionalValue: &agentregistrytypes.AutoDetectionConfiguration{
				Enabled: aws.Bool(false),
				// The scope of an existing configuration can't change, so the current one is sent back.
				Scope: current.AutoDetection.Configuration.Scope,
			},
		},
	}

	// After a failed update that left a record visibility change pending, the service rejects any
	// update that doesn't restate the intended configuration, so the pending change is sent again.
	if current.Status == agentregistrytypes.RegistryStatusUpdateFailed {
		input.RecordVisibilityConfiguration = agentRegistryPendingVisibilityUpdate(current.RecordVisibilityConfigurationState)
	}

	_, err = r.svc.UpdateRegistry(ctx, input)
	if err == nil {
		r.accepted()
		return nil
	}
	if agentRegistryIsNotFound(err) {
		return nil
	}

	return err
}

// liftQuarantines starts lifting every quarantine that this registry placed on its records, and returns how
// many of them are still in force or changing. Only the record that placed a quarantine reports who placed it,
// which is how the ones this registry placed are told apart from the ones it only follows.
func (r *AgentRegistryAutoDetection) liftQuarantines(ctx context.Context) (int, error) {
	pending := 0

	paginator := agentregistrycontrol.NewListRegistryRecordsPaginator(r.svc, &agentregistrycontrol.ListRegistryRecordsInput{
		RegistryId: r.RegistryID,
		MaxResults: aws.Int32(agentRegistryMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if agentRegistryIsNotFound(err) {
			return 0, nil
		}
		if err != nil {
			return 0, err
		}

		for i := range resp.RegistryRecords {
			item := &resp.RegistryRecords[i]
			if item.QuarantineStatus == "" {
				continue
			}

			placed, err := r.liftQuarantine(ctx, item.RecordId)
			if err != nil {
				return 0, err
			}
			if placed {
				pending++
			}
		}
	}

	return pending, nil
}

// liftQuarantine lifts the quarantine on one record if this registry placed it and it is in force. It reports
// whether this registry placed a quarantine on the record that hasn't been lifted yet.
func (r *AgentRegistryAutoDetection) liftQuarantine(ctx context.Context, recordID *string) (bool, error) {
	record, err := r.svc.GetRegistryRecord(ctx, &agentregistrycontrol.GetRegistryRecordInput{
		RegistryId: r.RegistryID,
		RecordId:   recordID,
	})
	if agentRegistryIsNotFound(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	if record.QuarantineStatus == "" || !agentRegistryPlacedQuarantine(record) {
		return false, nil
	}

	// QUARANTINING and UNQUARANTINING end on their own. Only a quarantine in force can be lifted.
	if record.QuarantineStatus != agentregistrytypes.QuarantineStatusQuarantined {
		return true, nil
	}

	_, err = r.svc.UnquarantineRegisteredWorkload(ctx, &agentregistrycontrol.UnquarantineRegisteredWorkloadInput{
		RegistryId: r.RegistryID,
		RecordId:   recordID,
	})
	if agentRegistryIsNotFound(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	return true, nil
}

// HandleWait waits while the update that turns auto-detection off is in progress. Once the registry has settled
// with auto-detection still on, an error is returned for the update to be retried, up to
// agentRegistryMaxAttempts times. If the last Remove failed, that error is returned.
func (r *AgentRegistryAutoDetection) HandleWait(ctx context.Context) error {
	if r.held {
		// A Failed item whose Remove just held: nil lets libnuke re-list it, which keeps it held while
		// the registry settles or a quarantine is lifted. An error would mark it Failed again.
		return nil
	}

	current, err := r.get(ctx)
	if agentRegistryIsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	status := agentRegistryStatus(string(current.Status), current.StatusReason)
	switch {
	case current.Status == agentregistrytypes.RegistryStatusCreating,
		current.Status == agentregistrytypes.RegistryStatusUpdating:
		// Wait for the update to finish even once the configuration reads as off, so the registry
		// is ready for its records and itself to be deleted.
		return r.wait("turning off auto-detection", status)
	case !agentRegistryAutoDetectionEnabled(current.AutoDetection):
		return nil
	case current.Status == agentregistrytypes.RegistryStatusUpdateFailed:
		return agentRegistrySettledError(r.removeErr, "turning off auto-detection failed", status)
	}

	return agentRegistrySettledError(r.removeErr, "auto-detection is still turned on", status)
}

func (r *AgentRegistryAutoDetection) get(ctx context.Context) (*agentregistrycontrol.GetRegistryOutput, error) {
	return r.svc.GetRegistry(ctx, &agentregistrycontrol.GetRegistryInput{
		RegistryId: r.RegistryID,
	})
}

func (r *AgentRegistryAutoDetection) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AgentRegistryAutoDetection) String() string {
	return ptr.ToString(r.RegistryID)
}

// agentRegistryPlacedQuarantine reports whether the record is the one that placed its quarantine. The same
// workload can have records in several registries, and only the record that placed the quarantine returns
// who placed it and when.
func agentRegistryPlacedQuarantine(record *agentregistrycontrol.GetRegistryRecordOutput) bool {
	return record.QuarantinedBy != nil || record.QuarantinedAt != nil
}

// agentRegistryPendingVisibilityUpdate returns the record visibility change that a failed update left pending,
// so it can be sent again, or nil if there is none.
func agentRegistryPendingVisibilityUpdate(
	state *agentregistrytypes.RecordVisibilityConfigurationState) agentregistrytypes.RecordVisibilityConfigurationUpdate {
	if state == nil || state.Pending == nil {
		return nil
	}

	switch state.Pending.Change {
	case agentregistrytypes.RecordVisibilityConfigurationChangePut:
		if state.Pending.Document == nil {
			return nil
		}

		return &agentregistrytypes.RecordVisibilityConfigurationUpdateMemberPut{
			Value: agentregistrytypes.RecordVisibilityConfigurationPut{
				Document: state.Pending.Document,
			},
		}
	case agentregistrytypes.RecordVisibilityConfigurationChangeDelete:
		return &agentregistrytypes.RecordVisibilityConfigurationUpdateMemberDelete{
			Value: agentregistrytypes.RecordVisibilityConfigurationDelete{},
		}
	}

	return nil
}
