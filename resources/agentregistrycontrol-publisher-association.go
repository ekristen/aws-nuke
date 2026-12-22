package resources

import (
	"context"
	"errors"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"
	agentregistrytypes "github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AgentRegistryPublisherAssociationResource = "AgentRegistryPublisherAssociation"

func init() {
	registry.Register(&registry.Registration{
		Name:     AgentRegistryPublisherAssociationResource,
		Scope:    nuke.Account,
		Resource: &AgentRegistryPublisherAssociation{},
		Lister:   &AgentRegistryPublisherAssociationLister{},
	})
}

type AgentRegistryPublisherAssociationLister struct {
	AgentRegistry
	svc AgentRegistryAPI
}

// List lists the associations between registry records and publishers. Each association is reported in the
// region of its record, so it is listed once even if the service returns associations from other regions, and
// is removed through the record's region.
func (l *AgentRegistryPublisherAssociationLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = agentregistrycontrol.NewFromConfig(*opts.Config)
	}

	paginator := agentregistrycontrol.NewListPublisherAssociationsPaginator(svc,
		&agentregistrycontrol.ListPublisherAssociationsInput{
			MaxResults: aws.Int32(agentRegistryMaxResults),
		})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, agentRegistryListError(err, opts.Region.Name)
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			if region := agentRegistryARNRegion(item.RecordArn); region != "" && region != opts.Region.Name {
				continue
			}

			resources = append(resources, &AgentRegistryPublisherAssociation{
				svc:                  svc,
				RecordARN:            item.RecordArn,
				PublisherARN:         item.Publisher,
				PublicIdentifier:     item.PublicIdentifier,
				Status:               item.Status,
				RecordOwnerAccountID: agentRegistryOptionalString(agentRegistryARNAccount(item.RecordArn)),
				accountID:            ptr.ToString(opts.AccountID),
			})
		}
	}

	return resources, nil
}

// AgentRegistryPublisherAssociation is the association of a registry record with a publisher, which publishes
// the record for public discovery. Removing it takes the record out of public discovery; the record stays.
type AgentRegistryPublisherAssociation struct {
	svc AgentRegistryAPI
	agentRegistryRetries

	RecordARN            *string                              `description:"The ARN of the associated registry record" libnuke:"uniqueKey"`
	PublisherARN         *string                              `description:"The ARN of the publisher"`
	PublicIdentifier     *string                              `description:"The public identifier assigned to the registry record"`
	Status               agentregistrytypes.AssociationStatus `description:"The status of the association"`
	RecordOwnerAccountID *string                              `description:"The ID of the account that owns the registry record"`

	// accountID is the account being nuked.
	accountID string
}

// Filter skips associations of records that another account owns. Only the account that created an
// association can remove it, and the service refuses everyone else with AccessDeniedException.
func (r *AgentRegistryPublisherAssociation) Filter() error {
	owner := ptr.ToString(r.RecordOwnerAccountID)
	if owner != "" && r.accountID != "" && owner != r.accountID {
		return errors.New("association was created by another account")
	}

	return nil
}

// Remove removes the association. Removing an association that is already gone succeeds.
func (r *AgentRegistryPublisherAssociation) Remove(ctx context.Context) error {
	return r.record(r.remove(ctx))
}

func (r *AgentRegistryPublisherAssociation) remove(ctx context.Context) error {
	if err := r.exhausted("removing the publisher association"); err != nil {
		return err
	}

	_, err := r.svc.DisassociatePublisher(ctx, &agentregistrycontrol.DisassociatePublisherInput{
		RecordArn: r.RecordARN,
	})
	if err == nil {
		r.accepted()
		return nil
	}
	if agentRegistryIsNotFound(err) {
		return nil
	}

	return err
}

// HandleWait bounds how long a removed association may stay listed. The list is eventually consistent, so an
// association can still appear for a few seconds after it is removed, and libnuke re-lists after this returns
// nil. Once it has been seen too often, an error is returned for the removal to be retried, up to
// agentRegistryMaxAttempts times. If the last Remove failed, that error is returned.
func (r *AgentRegistryPublisherAssociation) HandleWait(_ context.Context) error {
	if r.checks >= agentRegistryMaxChecks {
		return agentRegistrySettledError(r.removeErr,
			"publisher association is still listed after removal", string(r.Status))
	}

	r.checks++

	return nil
}

func (r *AgentRegistryPublisherAssociation) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AgentRegistryPublisherAssociation) String() string {
	if r.PublicIdentifier != nil {
		return *r.PublicIdentifier
	}

	return ptr.ToString(r.RecordARN)
}
