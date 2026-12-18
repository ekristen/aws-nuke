package resources

import (
	"context"
	"errors"
	"time"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol"
	agentregistrytypes "github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AgentRegistryPublisherResource = "AgentRegistryPublisher"

func init() {
	registry.Register(&registry.Registration{
		Name:     AgentRegistryPublisherResource,
		Scope:    nuke.Account,
		Resource: &AgentRegistryPublisher{},
		Lister:   &AgentRegistryPublisherLister{},
		// A publisher can't be deleted while records are associated with it. This is ordering only;
		// Remove reports the refused delete as a plain error to retry.
		DependsOn: []string{
			AgentRegistryPublisherAssociationResource,
		},
		AlternativeResource: "AWS::AgentRegistry::Publisher",
	})
}

type AgentRegistryPublisherLister struct {
	AgentRegistry
	svc AgentRegistryAPI
}

// List lists the publishers this account owns. Publishers aren't regional, so they are only listed in the
// partition's home region (see IsPublisherHomeRegion). ListPublishers also returns publishers that other
// accounts share with this one; those are kept so they show up, and filtered out.
func (l *AgentRegistryPublisherLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) || !l.IsPublisherHomeRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = agentregistrycontrol.NewFromConfig(*opts.Config)
	}

	paginator := agentregistrycontrol.NewListPublishersPaginator(svc, &agentregistrycontrol.ListPublishersInput{
		MaxResults: aws.Int32(agentRegistryMaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, agentRegistryListError(err, opts.Region.Name)
		}

		for i := range resp.Items {
			item := &resp.Items[i]
			publisher := &AgentRegistryPublisher{
				svc:              svc,
				ARN:              item.PublisherArn,
				Domain:           agentRegistryPublisherDomain(item.Value),
				IdentifierType:   item.IdentifierType,
				Status:           item.Status,
				AssociationCount: item.AssociationCount,
				CreatedAt:        item.CreatedAt,
				OwnerAccountID:   agentRegistryOptionalString(agentRegistryARNAccount(item.PublisherArn)),
				accountID:        ptr.ToString(opts.AccountID),
			}

			// A shared publisher is filtered out, so its tags aren't needed and may not be readable.
			if !publisher.shared() {
				publisher.Tags = agentRegistryPublisherTags(ctx, svc, opts.Logger, item.PublisherArn)
			}

			resources = append(resources, publisher)
		}
	}

	return resources, nil
}

type AgentRegistryPublisher struct {
	svc AgentRegistryAPI
	agentRegistryRetries

	ARN              *string                               `description:"The ARN of the publisher" libnuke:"uniqueKey"`
	Domain           *string                               `description:"The domain the publisher represents"`
	IdentifierType   agentregistrytypes.IdentifierType     `description:"The type of the publisher identifier (DOMAIN)"`
	Status           agentregistrytypes.VerificationStatus `description:"The domain verification status of the publisher"`
	AssociationCount *int32                                `description:"The number of registry records associated with the publisher"`
	OwnerAccountID   *string                               `description:"The ID of the account that owns the publisher"`
	CreatedAt        *time.Time                            `description:"The time that the publisher was created"`
	Tags             map[string]string                     `description:"The tags associated with the publisher"`

	// accountID is the account being nuked.
	accountID string
}

// Filter skips publishers that another account owns and shares with this one. Only the owner can delete them.
func (r *AgentRegistryPublisher) Filter() error {
	if r.shared() {
		return errors.New("publisher is owned by another account")
	}

	return nil
}

// shared reports whether the publisher belongs to another account. A publisher whose owner can't be read from
// its ARN counts as this account's, so it is never skipped silently.
func (r *AgentRegistryPublisher) shared() bool {
	owner := ptr.ToString(r.OwnerAccountID)
	return owner != "" && r.accountID != "" && owner != r.accountID
}

// Remove deletes the publisher. A publisher that is already gone counts as removed, and one that is already
// being deleted counts as an accepted attempt. One that still has associated records is refused, and that
// error is returned as is to be retried.
func (r *AgentRegistryPublisher) Remove(ctx context.Context) error {
	return r.record(r.remove(ctx))
}

func (r *AgentRegistryPublisher) remove(ctx context.Context) error {
	if err := r.exhausted("publisher deletion"); err != nil {
		return err
	}

	_, err := r.svc.DeletePublisher(ctx, &agentregistrycontrol.DeletePublisherInput{
		PublisherArn: r.ARN,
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
	case current.Status == agentregistrytypes.VerificationStatusDeleting:
		// A delete is already in progress. It counts as an attempt so a publisher that stays in
		// DELETING can't restart the checks forever.
		r.accepted()
		return nil
	}

	return err
}

// HandleWait waits while the publisher is being deleted. Once it has settled in any status other than gone, the
// delete didn't complete, so an error is returned for the delete to be retried, up to agentRegistryMaxAttempts
// times. If the last Remove failed, that error is returned.
func (r *AgentRegistryPublisher) HandleWait(ctx context.Context) error {
	current, err := r.get(ctx)
	if agentRegistryIsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	status := agentRegistryStatus(string(current.Status), current.StatusReason)
	if current.Status == agentregistrytypes.VerificationStatusDeleting {
		return r.wait("publisher deletion", status)
	}

	return agentRegistrySettledError(r.removeErr, "publisher is not being deleted", status)
}

func (r *AgentRegistryPublisher) get(ctx context.Context) (*agentregistrycontrol.GetPublisherOutput, error) {
	return r.svc.GetPublisher(ctx, &agentregistrycontrol.GetPublisherInput{
		PublisherArn: r.ARN,
	})
}

func (r *AgentRegistryPublisher) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AgentRegistryPublisher) String() string {
	return ptr.ToString(r.ARN)
}

// agentRegistryPublisherDomain returns the domain a publisher represents, or nil for an identifier type this
// SDK version doesn't know.
func agentRegistryPublisherDomain(value agentregistrytypes.Identifier) *string {
	if domain, ok := value.(*agentregistrytypes.IdentifierMemberDomain); ok {
		return ptr.String(domain.Value)
	}

	return nil
}

// agentRegistryPublisherTags returns the tags of a publisher, which GetPublisher reports. Tags only feed
// filters, so a failure is logged and the publisher is kept without tags rather than failing the listing.
func agentRegistryPublisherTags(ctx context.Context, svc AgentRegistryAPI, logger *logrus.Entry,
	publisherARN *string) map[string]string {
	resp, err := svc.GetPublisher(ctx, &agentregistrycontrol.GetPublisherInput{
		PublisherArn: publisherARN,
	})
	if err != nil {
		logger.WithError(err).Warnf("unable to fetch tags for agent registry publisher: %s", ptr.ToString(publisherARN))
		return nil
	}

	return resp.Tags
}
