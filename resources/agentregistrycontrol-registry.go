package resources

import (
	"context"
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

const AgentRegistryRegistryResource = "AgentRegistryRegistry"

func init() {
	registry.Register(&registry.Registration{
		Name:     AgentRegistryRegistryResource,
		Scope:    nuke.Account,
		Resource: &AgentRegistryRegistry{},
		Lister:   &AgentRegistryRegistryLister{},
		// A registry can't be deleted while auto-detection is on, and the service documents deleting its
		// records first. This is ordering only; Remove reports either case as a plain error to retry.
		DependsOn: []string{
			AgentRegistryAutoDetectionResource,
			AgentRegistryRegistryRecordResource,
		},
		AlternativeResource: "AWS::AgentRegistry::Registry",
	})
}

type AgentRegistryRegistryLister struct {
	AgentRegistry
	svc AgentRegistryAPI
}

func (l *AgentRegistryRegistryLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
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
			resources = append(resources, &AgentRegistryRegistry{
				svc:                  svc,
				ID:                   item.RegistryId,
				Name:                 item.Name,
				ARN:                  item.RegistryArn,
				Status:               item.Status,
				Description:          item.Description,
				AutoDetectionEnabled: ptr.Bool(agentRegistryAutoDetectionEnabled(item.AutoDetection)),
				AutoDetectionScope:   agentRegistryAutoDetectionScope(item.AutoDetection),
				CreatedAt:            item.CreatedAt,
				UpdatedAt:            item.UpdatedAt,
				Tags:                 agentRegistryTags(ctx, svc, opts.Logger, item.RegistryArn),
			})
		}
	}

	return resources, nil
}

type AgentRegistryRegistry struct {
	svc AgentRegistryAPI
	agentRegistryRetries

	ID                   *string                               `description:"The ID of the registry" libnuke:"uniqueKey"`
	Name                 *string                               `description:"The name of the registry"`
	ARN                  *string                               `description:"The ARN of the registry"`
	Status               agentregistrytypes.RegistryStatus     `description:"The status of the registry"`
	Description          *string                               `description:"The description of the registry"`
	AutoDetectionEnabled *bool                                 `description:"Whether auto-detection is turned on for the registry"`
	AutoDetectionScope   agentregistrytypes.AutoDetectionScope `description:"The auto-detection scope (ACCOUNT or ORGANIZATION)"`
	CreatedAt            *time.Time                            `description:"The time that the registry was created"`
	UpdatedAt            *time.Time                            `description:"The time that the registry was last updated"`
	Tags                 map[string]string                     `description:"The tags associated with the registry"`
}

// Remove starts the deletion of the registry, which the service finishes asynchronously along with the
// registry's workload identity. A registry that is still being created or updated holds. One that has
// auto-detection turned on or still has records is rejected, and that error is returned as is to be retried.
func (r *AgentRegistryRegistry) Remove(ctx context.Context) error {
	return r.record(r.remove(ctx))
}

func (r *AgentRegistryRegistry) remove(ctx context.Context) error {
	if err := r.exhausted("registry deletion"); err != nil {
		return err
	}

	_, err := r.svc.DeleteRegistry(ctx, &agentregistrycontrol.DeleteRegistryInput{
		RegistryId: r.ID,
	})
	if err == nil {
		r.accepted()
		return nil
	}
	if agentRegistryIsNotFound(err) {
		return nil
	}
	if !agentRegistryIsRejected(err) {
		return err
	}

	current, getErr := r.get(ctx)
	switch {
	case agentRegistryIsNotFound(getErr):
		return nil
	case getErr != nil:
		return err
	}

	switch current.Status {
	case agentregistrytypes.RegistryStatusCreating, agentregistrytypes.RegistryStatusUpdating:
		// The create or update ends on its own, so it is safe to hold.
		return r.hold("waiting for registry to settle, status is " + string(current.Status))
	case agentregistrytypes.RegistryStatusDeleting:
		// A delete is already in progress. It counts as an attempt so a registry that stays in
		// DELETING can't restart the checks forever.
		r.accepted()
		return nil
	}

	return err
}

// HandleWait waits while the registry is being deleted. Once it has settled in any status other than gone,
// the delete didn't complete, so an error is returned for the delete to be retried, up to
// agentRegistryMaxAttempts times. If the last Remove failed, that error is returned.
func (r *AgentRegistryRegistry) HandleWait(ctx context.Context) error {
	if r.held {
		// A Failed item whose Remove just held: nil lets libnuke re-list it, which keeps it held while
		// the registry is created or updated. An error would mark it Failed again.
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
	switch current.Status {
	case agentregistrytypes.RegistryStatusDeleting:
		return r.wait("registry deletion", status)
	case agentregistrytypes.RegistryStatusDeleteFailed:
		return agentRegistrySettledError(r.removeErr, "registry deletion failed", status)
	}

	return agentRegistrySettledError(r.removeErr, "registry is not being deleted", status)
}

func (r *AgentRegistryRegistry) get(ctx context.Context) (*agentregistrycontrol.GetRegistryOutput, error) {
	return r.svc.GetRegistry(ctx, &agentregistrycontrol.GetRegistryInput{
		RegistryId: r.ID,
	})
}

func (r *AgentRegistryRegistry) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AgentRegistryRegistry) String() string {
	return ptr.ToString(r.ID)
}

// agentRegistryAutoDetectionEnabled reports whether auto-detection is turned on, whether or not its status is
// ACTIVE. A registry with auto-detection turned on can't be deleted, even while the status is INACTIVE.
func agentRegistryAutoDetectionEnabled(autoDetection *agentregistrytypes.AutoDetection) bool {
	return autoDetection != nil && autoDetection.Configuration != nil && ptr.ToBool(autoDetection.Configuration.Enabled)
}

// agentRegistryAutoDetectionScope returns the scope of a registry's auto-detection configuration, if it has one.
func agentRegistryAutoDetectionScope(autoDetection *agentregistrytypes.AutoDetection) agentregistrytypes.AutoDetectionScope {
	if autoDetection == nil || autoDetection.Configuration == nil {
		return ""
	}

	return autoDetection.Configuration.Scope
}
