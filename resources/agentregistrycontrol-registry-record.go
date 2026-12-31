package resources

import (
	"context"
	"errors"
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

const AgentRegistryRegistryRecordResource = "AgentRegistryRegistryRecord"

func init() {
	registry.Register(&registry.Registration{
		Name:     AgentRegistryRegistryRecordResource,
		Scope:    nuke.Account,
		Resource: &AgentRegistryRegistryRecord{},
		Lister:   &AgentRegistryRegistryRecordLister{},
		// An auto-detected record can't be deleted while auto-detection is on, and a record's public
		// association is removed first. This is ordering only; Remove reports a refused delete as a
		// plain error to retry.
		DependsOn: []string{
			AgentRegistryAutoDetectionResource,
			AgentRegistryPublisherAssociationResource,
		},
		AlternativeResource: "AWS::AgentRegistry::RegistryRecord",
	})
}

type AgentRegistryRegistryRecordLister struct {
	AgentRegistry
	svc AgentRegistryAPI
}

func (l *AgentRegistryRegistryRecordLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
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
			records, err := l.listRecords(ctx, svc, opts, &resp.Registries[i])
			if err != nil {
				return nil, err
			}

			resources = append(resources, records...)
		}
	}

	return resources, nil
}

// listRecords lists the records of one registry. A registry that is gone by the time its records are listed
// has none left, so that counts as an empty list rather than a failed listing.
//
// A registry that is being deleted may refuse to list its records with ConflictException. Only that registry
// is skipped, so the records of the others are still listed. Its records are either deleted with it, or the
// delete fails, which AgentRegistryRegistry reports, and the registry is no longer skipped. A refusal for a
// registry in any other status fails the listing, so it stays visible.
func (l *AgentRegistryRegistryRecordLister) listRecords(ctx context.Context, svc AgentRegistryAPI,
	opts *nuke.ListerOpts, parent *agentregistrytypes.RegistrySummary) ([]resource.Resource, error) {
	resources := make([]resource.Resource, 0)

	paginator := agentregistrycontrol.NewListRegistryRecordsPaginator(svc, &agentregistrycontrol.ListRegistryRecordsInput{
		RegistryId: parent.RegistryId,
		MaxResults: aws.Int32(agentRegistryMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if agentRegistryIsNotFound(err) {
			return resources, nil
		}

		var conflict *agentregistrytypes.ConflictException
		if errors.As(err, &conflict) && parent.Status == agentregistrytypes.RegistryStatusDeleting {
			opts.Logger.WithError(err).Warnf("unable to list records of agent registry being deleted: %s",
				ptr.ToString(parent.RegistryId))
			return resources, nil
		}

		if err != nil {
			return nil, agentRegistryListError(err, opts.Region.Name)
		}

		for i := range resp.RegistryRecords {
			item := &resp.RegistryRecords[i]
			resources = append(resources, &AgentRegistryRegistryRecord{
				svc:                    svc,
				ID:                     item.RecordId,
				Name:                   item.Name,
				ARN:                    item.RecordArn,
				RegistryID:             parent.RegistryId,
				RegistryName:           parent.Name,
				RecordType:             item.RecordType,
				RecordVersion:          item.RecordVersion,
				Status:                 item.Status,
				CreatedByAutoDetection: item.CreatedByAutoDetection,
				QuarantineStatus:       item.QuarantineStatus,
				CreatedAt:              item.CreatedAt,
				UpdatedAt:              item.UpdatedAt,
				Tags:                   agentRegistryTags(ctx, svc, opts.Logger, item.RecordArn),
			})
		}
	}

	return resources, nil
}

type AgentRegistryRegistryRecord struct {
	svc AgentRegistryAPI
	agentRegistryRetries

	ID                     *string                                 `description:"The ID of the registry record"`
	Name                   *string                                 `description:"The name of the registry record"`
	ARN                    *string                                 `description:"The ARN of the registry record" libnuke:"uniqueKey"`
	RegistryID             *string                                 `description:"The ID of the registry that contains the record"`
	RegistryName           *string                                 `description:"The name of the registry that contains the record"`
	RecordType             agentregistrytypes.RecordType           `description:"The type of the registry record, such as MCP, AGENT or SKILL"`
	RecordVersion          *string                                 `description:"The version of the registry record"`
	Status                 agentregistrytypes.RegistryRecordStatus `description:"The status of the registry record"`
	CreatedByAutoDetection *bool                                   `description:"Whether auto-detection created the registry record"`
	QuarantineStatus       agentregistrytypes.QuarantineStatus     `description:"The quarantine status of the record's workload, if any"`
	CreatedAt              *time.Time                              `description:"The time that the registry record was created"`
	UpdatedAt              *time.Time                              `description:"The time that the registry record was last updated"`
	Tags                   map[string]string                       `description:"The tags associated with the registry record"`
}

// Remove deletes the record, which is synchronous. A record that is already gone, or whose registry is, counts
// as removed. A record that is still being created or updated holds. One that is quarantined, or auto-detected
// while auto-detection is on, is refused, and that error is returned as is to be retried.
func (r *AgentRegistryRegistryRecord) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteRegistryRecord(ctx, &agentregistrycontrol.DeleteRegistryRecordInput{
		RegistryId: r.RegistryID,
		RecordId:   r.ID,
	})
	if err == nil || agentRegistryIsNotFound(err) {
		return nil
	}
	if !agentRegistryIsRejected(err) {
		return err
	}

	current, getErr := r.svc.GetRegistryRecord(ctx, &agentregistrycontrol.GetRegistryRecordInput{
		RegistryId: r.RegistryID,
		RecordId:   r.ID,
	})
	switch {
	case agentRegistryIsNotFound(getErr):
		return nil
	case getErr != nil:
		return err
	case current.QuarantineStatus != "":
		// A quarantined record can't be deleted until the quarantine is lifted, which only a
		// registry with auto-detection on can do. Holding could last forever, so it's an error.
		return fmt.Errorf("%w (quarantine status is %s)", err, current.QuarantineStatus)
	}

	switch current.Status {
	case agentregistrytypes.RegistryRecordStatusCreating, agentregistrytypes.RegistryRecordStatusUpdating:
		// The create or update ends on its own, so it is safe to hold.
		return r.hold("waiting for registry record to settle, status is " + string(current.Status))
	}

	return err
}

func (r *AgentRegistryRegistryRecord) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AgentRegistryRegistryRecord) String() string {
	return ptr.ToString(r.ID)
}
