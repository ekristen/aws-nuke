package resources

import (
	"context"
	"fmt"

	"github.com/gotidy/ptr"
	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"
	amplifygen3types "github.com/aws/aws-sdk-go-v2/service/amplifygen3/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AmplifyGen3DomainAssociationResource = "AmplifyGen3DomainAssociation"

func init() {
	registry.Register(&registry.Registration{
		Name:                AmplifyGen3DomainAssociationResource,
		Scope:               nuke.Account,
		Resource:            &AmplifyGen3DomainAssociation{},
		Lister:              &AmplifyGen3DomainAssociationLister{},
		AlternativeResource: "AWS::AmplifyGen3::DomainAssociation",
	})
}

type AmplifyGen3DomainAssociationLister struct {
	AmplifyGen3
	svc AmplifyGen3API
}

func (l *AmplifyGen3DomainAssociationLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = amplifygen3.NewFromConfig(*opts.Config)
	}

	paginator := amplifygen3.NewListDomainAssociationsForAccountPaginator(svc,
		&amplifygen3.ListDomainAssociationsForAccountInput{
			MaxResults: aws.Int32(amplifyGen3MaxResults),
		})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.DomainAssociations {
			domain := &AmplifyGen3DomainAssociation{
				svc:        svc,
				AppName:    item.AppName,
				DomainName: item.DomainName,
				Status:     item.DomainStatus,
			}
			domain.describe(ctx, opts.Logger)

			resources = append(resources, domain)
		}
	}

	return resources, nil
}

// AmplifyGen3DomainAssociation is a custom domain of an Amplify Gen 3 app. Deleting it is asynchronous.
type AmplifyGen3DomainAssociation struct {
	svc AmplifyGen3API

	AppName           *string                                  `description:"The name of the app that the domain belongs to"`
	DomainName        *string                                  `description:"The fully qualified domain name"`
	ARN               *string                                  `description:"The ARN of the domain association"`
	Status            amplifygen3types.DomainAssociationStatus `description:"The status of the domain association"`
	DNSManagementType amplifygen3types.DnsManagementType       `description:"The DNS management type (ROUTE_53, MANUAL or NS_DELEGATION)"`
	Tags              map[string]string                        `description:"The tags associated with the domain association"`

	// deleteAttempts counts the deletes Amplify accepted in this run. It is never reset.
	deleteAttempts int
	// waitChecks counts the HandleWait checks since the last accepted delete.
	waitChecks int
	// removeErr is the error of the last Remove, unless it succeeded or holds. HandleWait reports it.
	removeErr error
}

// describe fills in the ARN, the DNS management type and the tags, which the account-wide listing doesn't
// return. They only feed filters, so a failure is logged and the domain is kept without them.
func (r *AmplifyGen3DomainAssociation) describe(ctx context.Context, logger *logrus.Entry) {
	domain, err := r.get(ctx)
	if err != nil {
		logger.WithError(err).Warnf("unable to describe amplify gen 3 domain association: %s", r.String())
		return
	}

	r.ARN = domain.DomainAssociationArn
	r.DNSManagementType = domain.DnsManagementType
	r.Tags = amplifyGen3Tags(ctx, r.svc, logger, domain.DomainAssociationArn)
}

func (r *AmplifyGen3DomainAssociation) Remove(ctx context.Context) error {
	err := r.remove(ctx)
	r.removeErr = amplifyGen3RemoveFailure(err)

	return err
}

func (r *AmplifyGen3DomainAssociation) remove(ctx context.Context) error {
	if r.deleteAttempts >= amplifyGen3MaxDeleteAttempts {
		return fmt.Errorf("domain association deletion did not complete after %d attempts", r.deleteAttempts)
	}

	_, err := r.svc.DeleteDomainAssociation(ctx, &amplifygen3.DeleteDomainAssociationInput{
		AppName:    r.AppName,
		DomainName: r.DomainName,
	})
	if err == nil {
		r.startWait()
		return nil
	}

	// Not found also covers a domain that was deleted with its app.
	if amplifyGen3IsNotFound(err) {
		return nil
	}

	// A conflict can mean the domain is changing state. Any other error is returned as is.
	if !amplifyGen3IsConflict(err) {
		return err
	}

	domain, getErr := r.get(ctx)
	switch {
	case amplifyGen3IsNotFound(getErr):
		return nil
	case getErr != nil:
		return err
	case domain.DomainStatus == amplifygen3types.DomainAssociationStatusDeleting:
		// A delete is already in progress. It counts as an attempt, so waiting on it stays capped.
		r.startWait()
		return nil
	case amplifyGen3DomainAssociationBusy(domain.DomainStatus):
		// The transition ends on its own, so it is safe to hold.
		return liberrors.ErrHoldResource(fmt.Sprintf(
			"waiting for domain association to settle, status is %s", domain.DomainStatus))
	}

	// Any other status, including the PENDING_* validations, which can last up to 72 hours, is not held.
	// The conflict is returned as is to be retried.
	return err
}

// startWait records a delete that is in progress, and starts a new set of checks for it.
func (r *AmplifyGen3DomainAssociation) startWait() {
	r.deleteAttempts++
	r.waitChecks = 0
}

// HandleWait waits while the domain is being deleted, up to amplifyGen3MaxWaitChecks times per delete. Once it
// has settled in any status other than gone, the delete didn't complete, so an error is returned for the delete
// to be retried, up to amplifyGen3MaxDeleteAttempts times. If the last Remove failed, that error is returned.
func (r *AmplifyGen3DomainAssociation) HandleWait(ctx context.Context) error {
	domain, err := r.get(ctx)
	if amplifyGen3IsNotFound(err) {
		return nil
	}
	if err != nil {
		return err
	}

	status := domain.DomainStatus
	if r.removeErr != nil {
		return amplifyGen3SettledError(r.removeErr, "", string(status))
	}

	switch status {
	case amplifygen3types.DomainAssociationStatusDeleting:
		r.waitChecks++
		return amplifyGen3WaitError(r.waitChecks, fmt.Sprintf("domain association status is %s", status))
	case amplifygen3types.DomainAssociationStatusDeleteFailed:
		return amplifyGen3SettledError(nil,
			fmt.Sprintf("domain association deletion failed (%s: %s)",
				domain.StatusReasonCode, ptr.ToString(domain.StatusMessage)),
			string(status))
	}

	return amplifyGen3SettledError(nil, "domain association is not being deleted", string(status))
}

func (r *AmplifyGen3DomainAssociation) get(ctx context.Context) (*amplifygen3.GetDomainAssociationOutput, error) {
	return r.svc.GetDomainAssociation(ctx, &amplifygen3.GetDomainAssociationInput{
		AppName:    r.AppName,
		DomainName: r.DomainName,
	})
}

func (r *AmplifyGen3DomainAssociation) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AmplifyGen3DomainAssociation) String() string {
	return fmt.Sprintf("%s -> %s", ptr.ToString(r.AppName), ptr.ToString(r.DomainName))
}

// amplifyGen3DomainAssociationBusy reports whether the domain is in a transition other than a delete, which
// ends on its own. The PENDING_* statuses wait on DNS changes outside AWS and aren't included.
func amplifyGen3DomainAssociationBusy(status amplifygen3types.DomainAssociationStatus) bool {
	switch status {
	case amplifygen3types.DomainAssociationStatusCreating,
		amplifygen3types.DomainAssociationStatusProvisioning,
		amplifygen3types.DomainAssociationStatusUpdating:
		return true
	default:
		return false
	}
}
